"""Background removal: RVM matte, composite over a solid colour or a blurred copy of the clip."""
from __future__ import annotations

from typing import Callable, Optional

from ffutil import VideoInfo
from frames import process_frames
from ops.specs import parse_remove_bg


def run(src: str, dst: str, info: VideoInfo, spec: dict,
        on_progress: Optional[Callable[[float], None]] = None) -> None:
    import torch
    from ops.matting import Matter
    from ops.tensor_ops import (frame_to_tensor, gaussian_blur, pick_device,
                                release_gpu, tensor_to_frame)

    cfg = parse_remove_bg(spec)
    device = pick_device()
    matter = Matter(device, info.width, info.height)
    solid = None
    if cfg["kind"] == "color":
        r, g, b = cfg["color"]
        solid = torch.tensor([r, g, b], device=device, dtype=torch.float32).view(1, 3, 1, 1) / 255.0
    # blur radius is given for 1080-wide frames; scale it to the real resolution
    sigma = cfg.get("radius", 0) * max(info.width, info.height) / 1920.0 * 1.0

    def frame_fn(frame, idx):
        with torch.no_grad():
            src = frame_to_tensor(frame, device)
            fgr, pha = matter.matte(src)
            bg = solid if solid is not None else gaussian_blur(src, sigma)
            out = fgr * pha + bg * (1.0 - pha)
        return tensor_to_frame(out)

    try:
        process_frames(src, dst, info, frame_fn, on_progress)
    finally:
        matter.close()
        release_gpu()
