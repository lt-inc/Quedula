"""Stream a video through a per-frame Python function using ffmpeg rawvideo pipes."""
from __future__ import annotations

import os
import subprocess
import tempfile
from typing import Callable, Optional

import numpy as np

from ffutil import Aborted, VideoInfo, audio_args, tail_file, video_encoder_args

FrameFn = Callable[[np.ndarray, int], np.ndarray]


def process_frames(src: str, dst: str, info: VideoInfo, frame_fn: FrameFn,
                   on_progress: Optional[Callable[[float], None]] = None) -> int:
    """Decode `src` to RGB frames, apply frame_fn(frame HxWx3 uint8, index) -> same shape,
    encode to `dst` (H.264 yuv420p + AAC, same size/fps, audio taken from `src`).

    on_progress(0..1) may raise Aborted. Returns the number of frames written.
    """
    w, h = info.width, info.height
    size = w * h * 3
    vf = [] if (w, h) == (info.raw_width, info.raw_height) else ["-vf", f"crop={w}:{h}:0:0"]
    rerr = tempfile.NamedTemporaryFile(prefix="ff-read-", suffix=".log", delete=False)
    werr = tempfile.NamedTemporaryFile(prefix="ff-write-", suffix=".log", delete=False)

    reader = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-nostdin", "-i", src, "-an", *vf, "-r", info.fps,
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        stdout=subprocess.PIPE, stderr=rerr, bufsize=size * 2)
    wcmd = ["ffmpeg", "-y", "-v", "error", "-nostdin",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", info.fps, "-i", "-"]
    if info.has_audio:
        wcmd += ["-i", src, "-map", "0:v:0", "-map", "1:a:0", *audio_args(info), "-shortest"]
    else:
        wcmd += ["-map", "0:v:0"]
    wcmd += [*video_encoder_args(), "-movflags", "+faststart", dst]
    writer = subprocess.Popen(wcmd, stdin=subprocess.PIPE, stderr=werr)

    total = info.est_frames
    n = 0
    ok = False
    try:
        assert reader.stdout is not None and writer.stdin is not None
        buf = bytearray(size)
        view = memoryview(buf)
        while True:
            got = 0
            while got < size:
                k = reader.stdout.readinto(view[got:])
                if not k:
                    break
                got += k
            if got < size:
                break  # EOF (a partial trailing frame is dropped)
            frame = np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 3)
            out = frame_fn(frame, n)
            if out.shape != frame.shape or out.dtype != np.uint8:
                raise RuntimeError(f"frame_fn returned {out.dtype}{out.shape}, expected uint8{frame.shape}")
            try:
                writer.stdin.write(np.ascontiguousarray(out).tobytes())
            except BrokenPipeError:
                raise RuntimeError(f"encoder died: {tail_file(werr.name)[-400:]}") from None
            n += 1
            if on_progress and n % 8 == 0:
                on_progress(min(0.99, n / total))
        writer.stdin.close()
        rc = writer.wait()
        reader.wait()
        if n == 0:
            raise RuntimeError(f"no frames decoded: {tail_file(rerr.name)[-400:]}")
        if rc != 0:
            raise RuntimeError(f"encoder failed ({rc}): {tail_file(werr.name)[-400:]}")
        ok = True
        return n
    finally:
        for p in (reader, writer):
            if p.poll() is None:
                p.kill()
                p.wait()
        for pipe in (reader.stdout, writer.stdin):
            try:
                if pipe is not None:
                    pipe.close()
            except (OSError, ValueError):
                pass
        rerr.close()
        werr.close()
        for f in (rerr.name, werr.name):
            try:
                os.unlink(f)
            except OSError:
                pass


__all__ = ["process_frames", "Aborted"]
