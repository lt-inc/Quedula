"""Parsing/clamping of the `ai` part of an EditSpec (pure Python, no heavy imports).

The BE already clamps values; this is defence in depth so a bad spec can never crash a kernel.
"""
from __future__ import annotations

import re
from typing import Any

DIRECTIONS = ("left", "right", "top", "bottom", "front")
CAPTION_STYLES = ("classic", "bold", "karaoke")
STEP_ORDER = ("remove_bg", "glow", "relight", "captions")  # fixed execution order inside a job
_HEX = re.compile(r"^#?([0-9a-fA-F]{6})$")


def clamp(v: Any, lo: float, hi: float, default: float) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    if f != f:  # NaN
        return default
    return max(lo, min(hi, f))


def parse_hex(value: Any, default: tuple[int, int, int] = (0, 177, 64)) -> tuple[int, int, int]:
    m = _HEX.match(str(value or "").strip())
    if not m:
        return default
    h = m.group(1)
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def parse_remove_bg(spec: Any) -> dict:
    bg = (spec or {}).get("background") or {}
    kind = bg.get("kind", "color")
    if kind == "video":
        path = bg.get("path")
        if not path:
            raise ValueError("background video was not downloaded (no path)")
        return {"kind": "video", "path": str(path),
                "x": clamp(bg.get("x"), 0, 1, 0.5), "y": clamp(bg.get("y"), 0, 1, 0.5),
                "zoom": clamp(bg.get("zoom"), 1, 4, 1)}
    if kind == "blur":
        return {"kind": "blur", "radius": clamp(bg.get("radius"), 5, 60, 25)}
    return {"kind": "color", "color": parse_hex(bg.get("color"))}


def parse_glow(spec: Any) -> dict:
    spec = spec or {}
    return {
        "color": parse_hex(spec.get("color"), (255, 180, 60)),
        "intensity": clamp(spec.get("intensity"), 0, 1, 0.8),
        "size": clamp(spec.get("size"), 2, 60, 18),
    }


def parse_relight(spec: Any) -> dict:
    spec = spec or {}
    d = spec.get("direction")
    return {
        "direction": d if d in DIRECTIONS else "front",
        "intensity": clamp(spec.get("intensity"), 0, 1, 0.5),
        "warmth": clamp(spec.get("warmth"), -1, 1, 0),
    }


def parse_captions(spec: Any) -> dict:
    spec = spec or {}
    style = spec.get("style")
    lang = str(spec.get("language") or "auto").strip().lower()
    if not re.fullmatch(r"[a-z]{2,3}(-[a-z]{2,4})?|auto", lang):
        lang = "auto"
    return {"style": style if style in CAPTION_STYLES else "bold", "language": lang}


def steps_for(ai: Any) -> list[str]:
    """Ordered list of requested ops (truthy values; `{}` still counts as requested)."""
    ai = ai or {}
    return [s for s in STEP_ORDER if s in ai and ai[s] is not None and ai[s] is not False]


# Relative cost of each op, used to spread job progress across the requested ops.
STEP_WEIGHT = {"remove_bg": 3.0, "glow": 3.0, "relight": 4.0, "captions": 2.0}


def progress_windows(steps: list[str], reserve_download: float = 0.02,
                     reserve_upload: float = 0.04) -> dict[str, tuple[float, float]]:
    """Map each step to a (lo, hi) slice of 0..1 job progress; the head is reserved for the
    download and the tail for the upload, so reported progress never goes backwards."""
    total = sum(STEP_WEIGHT[s] for s in steps) or 1.0
    span = 1.0 - reserve_upload - reserve_download
    out, acc = {}, reserve_download
    for s in steps:
        w = STEP_WEIGHT[s] / total * span
        out[s] = (acc, acc + w)
        acc += w
    return out
