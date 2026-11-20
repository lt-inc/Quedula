"""Auto captions: whisper word timestamps -> ASS (classic / bold / karaoke) -> burned in with ffmpeg."""
from __future__ import annotations

import logging
import os
import re
import shutil
from dataclasses import dataclass
from typing import Callable, Optional

from ffutil import VideoInfo, audio_args, run_ffmpeg, video_encoder_args
from ops.specs import parse_captions

log = logging.getLogger("editor-gpu.captions")

FONT_NAME = "DejaVu Sans"
FONTS_DIR = os.environ.get("FONTS_DIR", "/usr/share/fonts/truetype/dejavu")
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "small")

SENTENCE_END = re.compile(r"[.!?…]$")


@dataclass
class Word:
    start: float
    end: float
    text: str


@dataclass
class Group:
    start: float
    end: float
    words: list[Word]


# ---------- grouping ----------

def group_words(words: list[Word], max_words: int = 3, max_gap: float = 0.6, max_chars: int = 22) -> list[Group]:
    """Chunks of 2..4 words (target `max_words`, hard cap 4). A chunk breaks on a pause longer than
    max_gap, after sentence-ending punctuation, or when it would exceed max_chars. A lone trailing
    word is merged into the previous chunk when that keeps it <= 4 words."""
    max_words = max(2, min(4, max_words))
    groups: list[list[Word]] = []
    cur: list[Word] = []
    for w in words:
        if not w.text.strip():
            continue
        if cur:
            gap = w.start - cur[-1].end
            chars = sum(len(x.text) for x in cur) + len(cur) + len(w.text)
            if len(cur) >= max_words or gap > max_gap or (chars > max_chars and len(cur) >= 2):
                groups.append(cur)
                cur = []
        cur.append(w)
        if SENTENCE_END.search(w.text.strip()) and len(cur) >= 2:
            groups.append(cur)
            cur = []
    if cur:
        groups.append(cur)
    # merge a single-word tail into its predecessor if there was no real pause between them
    merged: list[list[Word]] = []
    for g in groups:
        if (len(g) == 1 and merged and len(merged[-1]) < 4
                and g[0].start - merged[-1][-1].end <= max_gap
                and not SENTENCE_END.search(merged[-1][-1].text.strip())):
            merged[-1].extend(g)
        else:
            merged.append(g)
    return [Group(g[0].start, g[-1].end, g) for g in merged]


# ---------- ASS ----------

def ass_time(t: float) -> str:
    cs = int(round(max(0.0, t) * 100))
    h, rem = divmod(cs, 360000)
    m, rem = divmod(rem, 6000)
    s, c = divmod(rem, 100)
    return f"{h}:{m:02d}:{s:02d}.{c:02d}"


def ass_escape(text: str) -> str:
    return (text.replace("\\", "").replace("{", "(").replace("}", ")")
            .replace("\r", " ").replace("\n", " ").strip())


# ASS colours are &HAABBGGRR
WHITE = "&H00FFFFFF"
YELLOW = "&H0000FFFF"
BLACK = "&H00000000"
HIGHLIGHT = "&H0000A5FF"  # orange (karaoke current word)


def style_params(style: str, width: int, height: int) -> dict:
    side = int(width * 0.06)
    if style == "classic":
        size = int(min(height * 0.042, width * 0.06))
        return dict(size=size, primary=WHITE, outline=BLACK, outline_w=max(2, round(size * 0.07)),
                    bold=0, upper=False, align=2, margin_v=int(height * 0.12), margin_lr=side)
    size = int(min(height * 0.06, width * 0.095))
    return dict(size=size, primary=YELLOW if style == "bold" else WHITE, outline=BLACK,
                outline_w=max(3, round(size * 0.09)), bold=-1, upper=True, align=2,
                margin_v=int(height * 0.28), margin_lr=side)


def build_ass(groups: list[Group], style: str, width: int, height: int) -> str:
    p = style_params(style, width, height)
    head = (
        "[Script Info]\nScriptType: v4.00+\nWrapStyle: 0\nScaledBorderAndShadow: yes\n"
        f"PlayResX: {width}\nPlayResY: {height}\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Default,{FONT_NAME},{p['size']},{p['primary']},{p['primary']},{p['outline']},&H80000000,"
        f"{p['bold']},0,0,0,100,100,0,0,1,{p['outline_w']},0,{p['align']},{p['margin_lr']},{p['margin_lr']},{p['margin_v']},1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = []

    def txt(w: Word) -> str:
        t = ass_escape(w.text)
        return t.upper() if p["upper"] else t

    for gi, g in enumerate(groups):
        # a group stays up until the next one starts (capped at +0.4s of silence)
        nxt = groups[gi + 1].start if gi + 1 < len(groups) else g.end + 0.4
        g_end = max(g.end, min(nxt, g.end + 0.4))
        if style != "karaoke":
            text = " ".join(txt(w) for w in g.words)
            lines.append(f"Dialogue: 0,{ass_time(g.start)},{ass_time(g_end)},Default,,0,0,0,,{text}")
            continue
        # karaoke: one event per word; the whole group is shown, the current word is highlighted
        for wi, cw in enumerate(g.words):
            start = g.start if wi == 0 else cw.start
            end = g.words[wi + 1].start if wi + 1 < len(g.words) else g_end
            if end <= start:
                continue
            parts = []
            for j, w in enumerate(g.words):
                parts.append(f"{{\\c{HIGHLIGHT}&}}{txt(w)}{{\\c{WHITE}&}}" if j == wi else txt(w))
            lines.append(f"Dialogue: 0,{ass_time(start)},{ass_time(end)},Default,,0,0,0,,{' '.join(parts)}")
    return head + "\n".join(lines) + "\n"


# ---------- whisper ----------

def words_from_result(result: dict) -> list[Word]:
    """Flatten whisper's result; a segment without word timings is spread evenly over its span."""
    out: list[Word] = []
    for seg in result.get("segments", []):
        ws = seg.get("words") or []
        if ws:
            for w in ws:
                t = str(w.get("word", "")).strip()
                if t:
                    out.append(Word(float(w["start"]), float(w["end"]), t))
            continue
        toks = str(seg.get("text", "")).split()
        if not toks:
            continue
        a, b = float(seg["start"]), float(seg["end"])
        step = (b - a) / len(toks)
        out.extend(Word(a + i * step, a + (i + 1) * step, t) for i, t in enumerate(toks))
    return out


def transcribe(path: str, language: str, device) -> list[Word]:
    import whisper
    root = os.path.join(os.environ.get("MODEL_CACHE_DIR", "/models"), "whisper")
    model = whisper.load_model(WHISPER_MODEL, device=device, download_root=root)
    try:
        result = model.transcribe(path, word_timestamps=True, fp16=False,  # Pascal: no fast fp16
                                  language=None if language == "auto" else language)
    finally:
        del model
    return words_from_result(result)


def run(src: str, dst: str, info: VideoInfo, spec: dict,
        on_progress: Optional[Callable[[float], None]] = None) -> bool:
    """Returns False (and copies src to dst) when no speech was found."""
    from ops.tensor_ops import pick_device, release_gpu
    cfg = parse_captions(spec)
    try:
        words = transcribe(src, cfg["language"], pick_device())
    finally:
        release_gpu()
    if on_progress:
        on_progress(0.5)
    groups = group_words(words, max_words=3 if cfg["style"] != "classic" else 4)
    if not groups:
        log.info("no speech detected, passing the video through")
        shutil.copyfile(src, dst)
        return False
    workdir = os.path.dirname(os.path.abspath(dst))
    ass_name = "captions.ass"
    with open(os.path.join(workdir, ass_name), "w", encoding="utf-8") as f:
        f.write(build_ass(groups, cfg["style"], info.width, info.height))
    vf = f"subtitles={ass_name}:fontsdir={FONTS_DIR}"
    args = ["-i", os.path.abspath(src), "-vf", vf, *video_encoder_args()]
    args += (audio_args(info) if info.has_audio else ["-an"])
    args += ["-movflags", "+faststart", os.path.abspath(dst)]
    run_ffmpeg(args, info.duration, (lambda p: on_progress(0.5 + 0.5 * p)) if on_progress else None, cwd=workdir)
    return True
