// Free subtitle analysis stays in the browser. Times in this module are in
// milliseconds until converted to the editor's whole-second, half-open trims.
export const MAX_TRANSCRIPT_BYTES = 1_000_000;

type Cue = { from: number; to: number; text: string };
export type TranscriptMoment = {
  start: number;
  end: number;
  signal: 'transcript';
  title: string;
  excerpt: string;
};

function timestamp(value: string) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value);
  if (!match) return NaN;
  const [, hours, mins, secs, ms] = match;
  return ((Number(hours ?? 0) * 60 + Number(mins)) * 60 + Number(secs)) * 1000 + Number(ms);
}

function parseCues(input: string, duration: number) {
  const cues: Cue[] = [];
  for (const block of input.replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/)) {
    const lines = block.trim().split('\n');
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue;
    const index = lines[0].includes('-->') ? 0 : 1; // optional cue identifier
    const [start, arrow, end, ...settings] = lines[index]?.trim().split(/\s+/) ?? [];
    if (arrow !== '-->' || !end || settings.some(s => !s.includes(':'))) continue;
    const from = timestamp(start);
    const to = timestamp(end);
    if (!(from < to && to <= duration * 1000)) continue;
    // Never parse cue markup as HTML or load embedded resources.
    const body = lines.slice(index + 1).join(' ');
    if (body.includes('-->')) continue;
    const text = body.replace(/<[^<>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (text) cues.push({ from, to, text });
  }
  return cues.sort((a, b) => a.from - b.from || a.to - b.to);
}

function shorten(value: string, max: number) {
  if (value.length <= max) return value;
  const prefix = value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '');
  const space = prefix.lastIndexOf(' ');
  return (space > max / 2 ? prefix.slice(0, space) : prefix) + '…';
}

function boundary(left?: Cue, right?: Cue) {
  return !left || !right || right.from - left.to >= 600 || /[.!?…]["'»”)]*$/.test(left.text);
}

export function transcriptMoments(input: string, length: number, duration: number): TranscriptMoment[] {
  if (!Number.isInteger(length) || length < 1 || length > 60 ||
      !Number.isFinite(duration) || duration < 1 || duration > 3600 ||
      input.length > MAX_TRANSCRIPT_BYTES || new TextEncoder().encode(input).length > MAX_TRANSCRIPT_BYTES) return [];
  const cues = parseCues(input, Math.floor(duration));
  let options: { moment: TranscriptMoment; score: number; words: Set<string>; clean: boolean }[] = [];
  // One candidate per start second: even on dense auto-captions each cue is
  // considered in at most 60 windows. Never truncate a cue to hit the target.
  let priorEnd = 0;
  for (let i = 0; i < cues.length; i++) {
    if (i) priorEnd = Math.max(priorEnd, cues[i - 1].to);
    const first = cues[i];
    const start = Math.floor(first.from / 1000);
    if (first.from < priorEnd || (i && cues[i - 1].from >= start * 1000)) continue;
    const question = first.text.includes('?');
    let through = first.to, best = -1, score = 0, text = '', excerpt = '', clean = false;
    for (let j = i; j < cues.length; j++) {
      const cue = cues[j];
      if (cue.from - through > 3000) break;
      through = Math.max(through, cue.to);
      const end = Math.ceil(through / 1000);
      if (end - start > length) break;
      if (text.length <= 160) text += (text ? ' ' : '') + cue.text.slice(0, 161);
      const next = cues[j + 1];
      // Never split overlapping speakers or an enclosed caption. Even after
      // rounding, prefer a seam that doesn't bleed into an adjacent caption.
      if (next && (next.from < through || next.to <= end * 1000)) continue;
      const safe = priorEnd <= start * 1000 && (!next || next.from >= end * 1000);
      // Prefer a complete thought and short question/answer over padding to the limit.
      const fit = 4 * (end - start) / length
        + (boundary(cue, next) ? 2 : 0)
        + (j > i && question ? 1 : 0);
      if ((safe && !clean) || (safe === clean && fit > score)) {
        clean = safe;
        best = end;
        score = fit;
        excerpt = text;
      }
    }
    if (best <= start) continue;
    const opening = excerpt.match(/^.{4,31}?[.!?…](?=\s|$)/)?.[0];
    const moment: TranscriptMoment = {
      start, end: best, signal: 'transcript', title: opening ?? shorten(excerpt, 32), excerpt: shorten(excerpt, 160),
    };
    const words = new Set(excerpt.toLowerCase().match(/[\p{L}\p{N}]+/gu));
    if (words.size) options.push({ moment, score: score + (boundary(cues[i - 1], first) ? 2 : 0), words, clean });
  }

  // Continuous caption tracks sometimes have no gap at a whole second.
  if (options.some(o => o.clean)) options = options.filter(o => o.clean);
  // Diversify across the recording, but don't force a weak result for every fifth.
  const selected: typeof options = [];
  const regions = new Set<number>();
  const region = (m: TranscriptMoment) => Math.floor(5 * m.start / duration);
  while (selected.length < 5 && options.length) {
    let best = options[0], bestScore = -Infinity;
    for (const option of options) {
      const score = option.score - (regions.has(region(option.moment)) ? 2 : 0);
      if (score > bestScore) {
        best = option;
        bestScore = score;
      }
    }
    selected.push(best);
    regions.add(region(best.moment));
    options = options.filter(({ moment, words }) => {
      if (moment.start < best.moment.end && moment.end > best.moment.start) return false;
      const shared = [...words].filter(word => best.words.has(word)).length;
      return shared < 0.8 * Math.min(words.size, best.words.size);
    });
  }
  return selected.map(option => option.moment);
}
