"""Op registry and capability detection (cheap: find_spec, plus one torch import for CUDA)."""
from __future__ import annotations

import importlib.util
import logging
import os
import shutil

log = logging.getLogger("editor-gpu.ops")


def _has(mod: str) -> bool:
    try:
        return importlib.util.find_spec(mod) is not None
    except (ImportError, ValueError):
        return False


def detect_caps() -> list[str]:
    """Ops this worker can run. An op is advertised only when its Python deps import and
    ffmpeg/ffprobe exist; torch ops additionally need CUDA (unless ALLOW_CPU=1)."""
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        log.error("ffmpeg/ffprobe not found: no capabilities")
        return []
    torch_ok = False
    if _has("torch") and _has("numpy"):
        try:
            import torch
            torch_ok = torch.cuda.is_available() or os.environ.get("ALLOW_CPU") == "1"
            if not torch_ok:
                log.warning("torch has no CUDA device; set ALLOW_CPU=1 to run on CPU anyway")
        except Exception as e:  # noqa: BLE001
            log.warning("torch import failed: %s", e)
    caps = []
    if torch_ok:
        caps.append("remove_bg")
        caps.append("glow")
        if _has("transformers"):
            caps.append("relight")
        else:
            log.warning("transformers missing: relight disabled")
        if _has("whisper"):
            caps.append("captions")
        else:
            log.warning("openai-whisper missing: captions disabled")
    return caps
