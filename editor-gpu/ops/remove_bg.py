"""Matte-based ops: background removal and outer rim glow share one RVM pass."""
from __future__ import annotations

from typing import Callable, Optional

from ffutil import VideoInfo
from frames import process_frames
from ops.specs import parse_glow, parse_remove_bg


def process(src: str, dst: str, info: VideoInfo, bg_spec: Optional[dict], glow_spec: Optional[dict],
            on_progress: Optional[Callable[[float], None]] = None) -> None:
    """Matte every frame; optionally replace the background (bg_spec) and/or add a coloured
    halo around the silhouette (glow_spec). With no bg_spec the original background is kept."""
    import torch
    from ops.matting import Matter
    from ops.tensor_ops import (frame_to_tensor, gaussian_blur, outer_glow, pick_device,
                                release_gpu, screen, tensor_to_frame)

    bg_cfg = parse_remove_bg(bg_spec) if bg_spec is not None else None
    glow_cfg = parse_glow(glow_spec) if glow_spec is not None else None
    device = pick_device()
    matter = Matter(device, info.width, info.height)
    scale = max(info.width, info.height) / 1920.0  # radii/sizes are given for 1080x1920 frames

    solid = None
    if bg_cfg and bg_cfg["kind"] == "color":
        r, g, b = bg_cfg["color"]
        solid = torch.tensor([r, g, b], device=device, dtype=torch.float32).view(1, 3, 1, 1) / 255.0
    blur_sigma = (bg_cfg.get("radius", 0) * scale) if bg_cfg else 0.0

    bgvid = None
    if bg_cfg and bg_cfg["kind"] == "video":
        from ops.bgvideo import LoopingVideo
        bgvid = LoopingVideo(bg_cfg["path"], info.width, info.height, info.fps,
                             bg_cfg["x"], bg_cfg["y"], bg_cfg["zoom"])

    glow_rgb = None
    if glow_cfg:
        r, g, b = glow_cfg["color"]
        glow_rgb = torch.tensor([r, g, b], device=device, dtype=torch.float32).view(1, 3, 1, 1) / 255.0
    glow_sigma = (glow_cfg["size"] * scale / 2.0) if glow_cfg else 0.0

    def frame_fn(frame, idx):
        with torch.no_grad():
            src = frame_to_tensor(frame, device)
            fgr, pha = matter.matte(src)
            if bg_cfg is None:
                bg = src  # keep the original scene
            elif bgvid is not None:
                bg = frame_to_tensor(bgvid.read(), device)  # next frame of the (looped) background clip
            elif solid is not None:
                bg = solid
            else:
                bg = gaussian_blur(src, blur_sigma)
            if glow_cfg:
                bg = screen(bg, outer_glow(pha, glow_rgb, glow_cfg["intensity"], glow_sigma))
            out = fgr * pha + bg * (1.0 - pha)
        return tensor_to_frame(out)

    try:
        process_frames(src, dst, info, frame_fn, on_progress)
    finally:
        if bgvid is not None:
            bgvid.close()
        matter.close()
        release_gpu()


def run(src: str, dst: str, info: VideoInfo, spec: dict,
        on_progress: Optional[Callable[[float], None]] = None) -> None:
    """remove_bg; a `glow` key (merged in by the job runner) is applied in the same pass."""
    spec = spec or {}
    process(src, dst, info, spec, spec.get("glow"), on_progress)
