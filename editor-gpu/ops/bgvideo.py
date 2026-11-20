"""A background video streamed frame by frame, scaled to cover the target size and looped."""
from __future__ import annotations

import subprocess

import numpy as np


class LoopingVideo:
    """Yields RGB frames of `path` at the target size and fps, restarting from the beginning
    when the clip ends, so a short background covers a longer video. Audio is ignored."""

    def __init__(self, path: str, width: int, height: int, fps: str):
        self.w, self.h = width, height
        self.size = width * height * 3
        # cover: scale up until both sides are covered, then crop the overflow (like CSS cover)
        vf = (f"scale={width}:{height}:force_original_aspect_ratio=increase,"
              f"crop={width}:{height},fps={fps}")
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
