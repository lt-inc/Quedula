"""ffmpeg/ffprobe helpers: probing, encoder choice, progress-aware runs.

Pure stdlib — importable (and unit-testable) on machines without torch/GPU.
"""
from __future__ import annotations

import json
import logging
import os
import subprocess
import tempfile
import threading
from dataclasses import dataclass
from typing import Callable, Optional

log = logging.getLogger("editor-gpu.ffmpeg")


class Aborted(Exception):
    """Raised from a progress callback to stop the work (cancelled / shutdown)."""


@dataclass
class VideoInfo:
    width: int          # even (yuv420p requirement)
    height: int         # even
    raw_width: int
    raw_height: int
    fps: str            # ffmpeg rational, e.g. "30000/1001"
    fps_float: float
    duration: float
    has_audio: bool
    audio_codec: Optional[str]

    @property
    def est_frames(self) -> int:
        return max(1, int(round(self.duration * self.fps_float)))


def _parse_rate(raw: str) -> tuple[str, float]:
    try:
        num, _, den = raw.partition("/")
        n, d = float(num), float(den or 1)
        if n > 0 and d > 0:
            return raw if den else f"{int(n)}/1", n / d
    except ValueError:
        pass
    return "30/1", 30.0


def probe(path: str) -> VideoInfo:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", path],
        check=True, capture_output=True, text=True, timeout=120,
    ).stdout
    data = json.loads(out)
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    if video is None:
        raise RuntimeError("no video stream in input")
    audio = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    fps, fps_f = _parse_rate(video.get("avg_frame_rate") or "")
    if fps_f <= 0 or video.get("avg_frame_rate") in (None, "0/0"):
        fps, fps_f = _parse_rate(video.get("r_frame_rate") or "")
    duration = 0.0
    for src in (video.get("duration"), (data.get("format") or {}).get("duration")):
        try:
            duration = float(src)
            if duration > 0:
                break
        except (TypeError, ValueError):
            pass
    w, h = int(video["width"]), int(video["height"])
    return VideoInfo(
        width=w - (w % 2), height=h - (h % 2), raw_width=w, raw_height=h,
        fps=fps, fps_float=fps_f, duration=duration,
        has_audio=audio is not None, audio_codec=(audio or {}).get("codec_name"),
    )


_nvenc_ok: Optional[bool] = None


def has_nvenc() -> bool:
    """True when h264_nvenc really works here (listed AND a tiny test encode succeeds)."""
    global _nvenc_ok
    if _nvenc_ok is not None:
        return _nvenc_ok
    if os.environ.get("USE_NVENC", "auto").lower() in ("0", "false", "no"):
        _nvenc_ok = False
        return False
    try:
        r = subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.2",
             "-c:v", "h264_nvenc", "-f", "null", "-"],
            capture_output=True, timeout=30,
        )
        _nvenc_ok = r.returncode == 0
    except (OSError, subprocess.SubprocessError):
        _nvenc_ok = False
    log.info("h264_nvenc %s", "available" if _nvenc_ok else "unavailable, using libx264")
    return _nvenc_ok


def video_encoder_args() -> list[str]:
    if has_nvenc():
        return ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "21", "-b:v", "0",
                "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"]


def audio_args(info: VideoInfo) -> list[str]:
    """Copy AAC as is, transcode anything else to AAC (contract: output is H.264 + AAC)."""
    if info.audio_codec == "aac":
        return ["-c:a", "copy"]
    return ["-c:a", "aac", "-b:a", "160k"]


def tail_file(path: str, n: int = 1500) -> str:
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - n))
            return f.read().decode("utf-8", "replace").strip()
    except OSError:
        return ""


def run_ffmpeg(args: list[str], duration: float = 0.0,
               on_progress: Optional[Callable[[float], None]] = None,
               cwd: Optional[str] = None) -> None:
    """Run `ffmpeg <args>` with -progress parsing. on_progress(0..1); it may raise Aborted."""
    err = tempfile.NamedTemporaryFile(prefix="ffmpeg-err-", suffix=".log", delete=False)
    cmd = ["ffmpeg", "-y", "-v", "error", "-nostdin", "-progress", "pipe:1", "-nostats"] + args
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=err, text=True, cwd=cwd)
    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            if on_progress and duration > 0 and line.startswith("out_time_us="):
                try:
                    on_progress(min(0.99, max(0.0, int(line.split("=", 1)[1]) / 1e6 / duration)))
                except ValueError:
                    pass
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"ffmpeg failed ({rc}): {tail_file(err.name)[-400:]}")
    except BaseException:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        raise
    finally:
        err.close()
        try:
            os.unlink(err.name)
        except OSError:
            pass


def downsample_ratio(width: int, height: int, target_long_side: int = 512) -> float:
    """RVM downsample_ratio so the matting network sees ~target_long_side px on the long side.

    512 keeps fp32 RVM well inside 6 GB (GTX 1060) even for 1080x1920; small clips run at 1.0.
    """
    long_side = max(width, height)
    if long_side <= target_long_side:
        return 1.0
    return max(0.1, round(target_long_side / long_side, 3))


class Throttle:
    """Rate-limits progress reports (min interval seconds AND whole-percent change)."""

    def __init__(self, fn: Callable[[int, str], None], interval: float = 1.5,
                 clock: Callable[[], float] | None = None):
        import time
        self.fn, self.interval = fn, interval
        self.clock = clock or time.monotonic
        self.last_t = -1e9
        self.last_p = -1
        self.lock = threading.Lock()

    def __call__(self, percent: float, message: str = "", force: bool = False) -> None:
        p = int(max(0, min(100, percent)))
        with self.lock:
            now = self.clock()
            if not force and (now - self.last_t < self.interval or p == self.last_p):
                return
            self.last_t, self.last_p = now, p
        self.fn(p, message)
