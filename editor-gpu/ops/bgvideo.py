"""A background video streamed frame by frame, scaled to cover the target size and looped."""
from __future__ import annotations

import subprocess

import numpy as np


def cover_filter(width: int, height: int, fps: str, x: float = 0.5, y: float = 0.5, zoom: float = 1.0) -> str:
    """ffmpeg filter that scales a clip to cover width x height (times `zoom`), then crops the
    window at (x, y) in 0..1 of the overflow: the same maths as CSS object-fit: cover with
    object-position and a zoom, so the browser preview and the render agree. Expressions are
    evaluated by ffmpeg on the decoded (already rotated) frame, so no probing is needed."""
    s = f"max({width}/iw,{height}/ih)*{zoom:.4f}"
    return (f"scale=w='ceil(iw*{s})':h='ceil(ih*{s})',"
            f"crop={width}:{height}:x='(in_w-{width})*{x:.4f}':y='(in_h-{height})*{y:.4f}',fps={fps}")


class LoopingVideo:
    """Yields RGB frames of `path` at the target size and fps, restarting from the beginning
    when the clip ends, so a short background covers a longer video. Audio is ignored."""

    def __init__(self, path: str, width: int, height: int, fps: str,
                 x: float = 0.5, y: float = 0.5, zoom: float = 1.0):
        self.w, self.h = width, height
        self.size = width * height * 3
        vf = cover_filter(width, height, fps, x, y, zoom)
        self.proc = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-nostdin", "-stream_loop", "-1", "-i", path, "-an",
             "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=self.size * 2)
        self._buf = bytearray(self.size)

    def read(self) -> np.ndarray:
        assert self.proc.stdout is not None
        view = memoryview(self._buf)
        got = 0
        while got < self.size:
            k = self.proc.stdout.readinto(view[got:])
            if not k:
                raise RuntimeError("the background video produced no frames (broken or unsupported file)")
            got += k
        return np.frombuffer(self._buf, dtype=np.uint8).reshape(self.h, self.w, 3).copy()

    def close(self) -> None:
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.wait()
        try:
            if self.proc.stdout is not None:
                self.proc.stdout.close()
        except (OSError, ValueError):
            pass
