"""Outer rim glow without touching the background (see ops/remove_bg.process)."""
from __future__ import annotations

from typing import Callable, Optional

from ffutil import VideoInfo
from ops import remove_bg


def run(src: str, dst: str, info: VideoInfo, spec: dict,
        on_progress: Optional[Callable[[float], None]] = None) -> None:
    remove_bg.process(src, dst, info, None, spec or {}, on_progress)
