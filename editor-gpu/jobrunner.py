"""Runs one claimed job: download -> ops (remove_bg -> relight -> captions) -> upload."""
from __future__ import annotations

import logging
import os
from typing import Callable

from ffutil import Aborted, Throttle, probe
from ops import specs

log = logging.getLogger("editor-gpu.job")

MESSAGES = {
    "remove_bg": "Удаляю фон…",
    "glow": "Добавляю свечение по контуру…",
    "relight": "Переосвещаю сцену…",
    "captions": "Генерирую субтитры…",
}


def load_op(name: str):
    """Import the op module lazily so a broken optional dep only breaks its own op."""
    if name == "remove_bg":
        from ops import remove_bg as m
    elif name == "glow":
        from ops import glow as m
    elif name == "relight":
        from ops import relight as m
    elif name == "captions":
        from ops import captions as m
    else:
        raise RuntimeError(f"unknown op {name}")
    return m


def run_job(job: dict, *, s3, report: Callable[..., None], workdir: str, caps: list[str],
            should_stop: Callable[[], bool], op_loader=load_op, probe_fn=probe) -> None:
    """report(percent, message, force=False) may raise JobCancelled (BE said 409).
    should_stop() -> True means the worker is shutting down: abort with Aborted (no fail report)."""
    steps = specs.steps_for(job.get("ai"))
    if not steps:
        raise RuntimeError("job has no ai operations")
    ai = dict(job["ai"])
    rb = ai.get("remove_bg")
    if rb and (rb.get("background") or {}).get("kind") == "video":
        # the backend resolved the library video to an object key; fetch it next to the input
        key = rb["background"].get("key")
        if not key:
            raise RuntimeError("background video key is missing")
        bg_path = os.path.join(workdir, "bg.mp4")
        report(1, "Скачиваю фоновое видео…", force=True)
        s3.download(key, bg_path)
        ai["remove_bg"] = {**rb, "background": {**rb["background"], "path": bg_path}}
    if "remove_bg" in steps and "glow" in steps:
        # one matting pass instead of two: remove_bg applies the glow itself
        steps.remove("glow")
        ai["remove_bg"] = {**(ai["remove_bg"] or {}), "glow": ai["glow"] or {}}
    missing = [s for s in steps if s not in caps]
    if missing:
        raise RuntimeError(f"worker cannot run: {', '.join(missing)}")

    cur = os.path.join(workdir, "in.mp4")
    report(1, "Скачиваю исходник…", force=True)
    s3.download(job["input_key"], cur)
    info = probe_fn(cur)
    windows = specs.progress_windows(steps)

    for i, step in enumerate(steps):
        lo, hi = windows[step]
        message = MESSAGES[step]
        report(lo * 100, message, force=True)

        def on_progress(frac: float, lo=lo, hi=hi, message=message) -> None:
            if should_stop():
                raise Aborted("worker shutting down")
            report((lo + (hi - lo) * frac) * 100, message)

        out = os.path.join(workdir, f"step{i}_{step}.mp4")
        mod = op_loader(step)
        mod.run(cur, out, info, ai[step], on_progress)
        if not os.path.exists(out) or os.path.getsize(out) == 0:
            raise RuntimeError(f"{step} produced no output")
        if cur != os.path.join(workdir, "in.mp4"):
            _rm(cur)
        cur = out

    report((1 - 0.04) * 100, "Загружаю результат…", force=True)
    s3.upload(cur, job["output_key"], "video/mp4")


def _rm(path: str) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass
