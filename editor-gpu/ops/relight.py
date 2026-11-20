"""Best-effort relighting (v1): depth -> normals -> Lambertian directional light.

Pipeline per frame: RVM matte + Depth Anything V2 Small depth (EMA-smoothed against flicker)
-> normals from the depth height-field -> directional diffuse term + warm/cool tint, mixed
into the frame (full strength on the subject, weaker on the background).
This is a shading trick, not physically based relighting; it is isolated so that a failure
only affects jobs that ask for `relight`.
"""
from __future__ import annotations

import logging
import os
from typing import Callable, Optional

from ffutil import VideoInfo
from frames import process_frames
from ops.specs import parse_relight

log = logging.getLogger("editor-gpu.relight")

DEPTH_MODEL = os.environ.get("DEPTH_MODEL", "depth-anything/Depth-Anything-V2-Small-hf")
# (x right, y down, z towards the viewer) — vector pointing TO the light
LIGHT_DIRS = {
    "left": (-0.75, 0.0, 0.66),
    "right": (0.75, 0.0, 0.66),
    "top": (0.0, -0.75, 0.66),
    "bottom": (0.0, 0.75, 0.66),
    "front": (0.0, 0.0, 1.0),
}
DEPTH_LONG_SIDE = 518  # Depth Anything's native size; multiples of 14
EMA = 0.6              # weight of the new depth frame in the temporal smoothing


def light_vector(direction: str) -> tuple[float, float, float]:
    x, y, z = LIGHT_DIRS.get(direction, LIGHT_DIRS["front"])
    n = (x * x + y * y + z * z) ** 0.5
    return x / n, y / n, z / n


def depth_input_size(width: int, height: int, long_side: int = DEPTH_LONG_SIDE, mult: int = 14) -> tuple[int, int]:
    """(h, w) for the depth network: long side ~long_side, both multiples of 14."""
    scale = long_side / max(width, height)
    h = max(mult, int(round(height * scale / mult)) * mult)
    w = max(mult, int(round(width * scale / mult)) * mult)
    return h, w


class _Depth:
    def __init__(self, device):
        import torch
        from transformers import AutoModelForDepthEstimation
        cache = os.path.join(os.environ.get("MODEL_CACHE_DIR", "/models"), "hf")
        self.model = AutoModelForDepthEstimation.from_pretrained(DEPTH_MODEL, cache_dir=cache).eval().to(device).float()
        self.device = device
        self.mean = torch.tensor([0.485, 0.456, 0.406], device=device).view(1, 3, 1, 1)
        self.std = torch.tensor([0.229, 0.224, 0.225], device=device).view(1, 3, 1, 1)
        self.prev = None
        self.lo = self.hi = None

    def nearness(self, src, size):
        """src (1,3,H,W) 0..1 -> nearness (1,1,H,W) in 0..1 (1 = close), temporally smoothed."""
        import torch
        import torch.nn.functional as F
        h, w = src.shape[-2:]
        x = F.interpolate(src, size=size, mode="bilinear", align_corners=False)
        x = (x - self.mean) / self.std
        with torch.no_grad():
            d = self.model(pixel_values=x).predicted_depth  # (1,h,w), larger = closer
        d = F.interpolate(d.unsqueeze(1), size=(h, w), mode="bilinear", align_corners=False)
        lo, hi = torch.quantile(d.flatten()[::97], torch.tensor([0.02, 0.98], device=d.device))
        # EMA on the normalisation range too: per-frame min/max would flicker
        self.lo = lo if self.lo is None else EMA * lo + (1 - EMA) * self.lo
        self.hi = hi if self.hi is None else EMA * hi + (1 - EMA) * self.hi
        d = ((d - self.lo) / (self.hi - self.lo + 1e-6)).clamp(0, 1)
        self.prev = d if self.prev is None else EMA * d + (1 - EMA) * self.prev
        return self.prev

    def close(self):
        self.model = None
        self.prev = None


def normals_from_nearness(near, strength: float = 6.0):
    """(1,1,H,W) nearness -> (1,3,H,W) unit normals of the height-field z = strength * near."""
    import torch
    import torch.nn.functional as F
    from ops.tensor_ops import gaussian_blur
    z = gaussian_blur(near, 2.0) * strength
    kx = torch.tensor([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], device=z.device, dtype=z.dtype).view(1, 1, 3, 3) / 8.0
    ky = kx.transpose(2, 3)
    zp = F.pad(z, (1, 1, 1, 1), mode="replicate")
    dzdx, dzdy = F.conv2d(zp, kx), F.conv2d(zp, ky)
    n = torch.cat([-dzdx * 4.0, -dzdy * 4.0, torch.ones_like(z)], dim=1)
    return n / n.norm(dim=1, keepdim=True).clamp_min(1e-6)


def run(src: str, dst: str, info: VideoInfo, spec: dict,
        on_progress: Optional[Callable[[float], None]] = None) -> None:
    import torch
    from ops.matting import Matter
    from ops.tensor_ops import frame_to_tensor, pick_device, release_gpu, tensor_to_frame

    cfg = parse_relight(spec)
    device = pick_device()
    matter = Matter(device, info.width, info.height)
    depth = _Depth(device)
    size = depth_input_size(info.width, info.height)
    L = torch.tensor(light_vector(cfg["direction"]), device=device, dtype=torch.float32).view(1, 3, 1, 1)
    k, warmth = cfg["intensity"], cfg["warmth"]
    tint = torch.tensor([1.0 + 0.30 * warmth, 1.0, 1.0 - 0.30 * warmth], device=device).view(1, 3, 1, 1)

    def frame_fn(frame, idx):
        with torch.no_grad():
            src_t = frame_to_tensor(frame, device)
            _, pha = matter.matte(src_t)
            near = depth.nearness(src_t, size)
            n = normals_from_nearness(near)
            lambert = (n * L).sum(dim=1, keepdim=True).clamp(0, 1)           # 0..1
            # shading relative to a "neutral" 0.7 so the average brightness is roughly preserved
            gain = 1.0 + k * 1.1 * (lambert - 0.7)
            weight = 0.35 + 0.65 * pha                                        # subject full, background softer
            gain = 1.0 + (gain - 1.0) * weight
            warm = 1.0 + (tint - 1.0) * (k * lambert * weight)
            out = src_t * gain * warm
        return tensor_to_frame(out)

    try:
        process_frames(src, dst, info, frame_fn, on_progress)
    finally:
        depth.close()
        matter.close()
        release_gpu()
