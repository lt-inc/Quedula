"""Robust Video Matting (mobilenetv3), fp32 — shared by remove_bg and relight."""
from __future__ import annotations

import logging
import os

from ffutil import downsample_ratio

log = logging.getLogger("editor-gpu.matting")


def _cache_dir() -> str:
    return os.path.join(os.environ.get("MODEL_CACHE_DIR", "/models"), "torch-hub")


class Matter:
    """Holds the RVM model and its recurrent state. One instance per video (call reset())."""

    def __init__(self, device, width: int, height: int):
        import torch
        torch.hub.set_dir(_cache_dir())
        # Pascal (GTX 1060) has crippled fp16: stay in fp32.
        self.model = torch.hub.load("PeterL1n/RobustVideoMatting", "mobilenetv3", trust_repo=True)
        self.model = self.model.eval().to(device).float()
        self.device = device
        self.ratio = downsample_ratio(width, height)
        self.rec = [None] * 4
        log.info("RVM loaded on %s, downsample_ratio=%s", device, self.ratio)

    def reset(self) -> None:
        self.rec = [None] * 4

    def matte(self, src):
        """src: (1,3,H,W) float 0..1 -> (fgr (1,3,H,W), pha (1,1,H,W))."""
        import torch
        with torch.no_grad():
            fgr, pha, *self.rec = self.model(src, *self.rec, self.ratio)
        return fgr, pha

    def close(self) -> None:
        self.model = None
        self.rec = [None] * 4
