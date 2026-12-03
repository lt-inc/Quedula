import type { ColorSpec, EditSpec, EditorCapabilities, EditJob } from '@/lib/api';

// Defaults and ranges mirror EDITOR.md. A field equal to its default is omitted
// from the spec, so an untouched editor yields an empty spec.

/** Translator scoped to the `editor` namespace. */
export type Tr = (key: string, values?: Record<string, string | number>) => string;

export type NumericColorKey = Exclude<keyof ColorSpec, 'lut' | 'lut_strength'>;

export const COLOR_SLIDERS: {
  key: NumericColorKey;
  min: number;
  max: number;
  step: number;
  def: number;
}[] = [
  { key: 'brightness', min: -0.5, max: 0.5, step: 0.01, def: 0 },
  { key: 'contrast', min: 0.5, max: 2, step: 0.01, def: 1 },
  { key: 'saturation', min: 0, max: 2, step: 0.01, def: 1 },
  { key: 'gamma', min: 0.5, max: 2, step: 0.01, def: 1 },
  { key: 'temperature', min: -1, max: 1, step: 0.01, def: 0 },
  { key: 'tint', min: -1, max: 1, step: 0.01, def: 0 },
  { key: 'shadows', min: -1, max: 1, step: 0.01, def: 0 },
  { key: 'highlights', min: -1, max: 1, step: 0.01, def: 0 },
  { key: 'vibrance', min: 0, max: 1, step: 0.01, def: 0 },
  { key: 'vignette', min: 0, max: 1, step: 0.01, def: 0 },
  { key: 'sharpen', min: 0, max: 1, step: 0.01, def: 0 },
  { key: 'grain', min: 0, max: 1, step: 0.01, def: 0 },
];

const COLOR_DEF: Record<string, number> = Object.fromEntries(
  COLOR_SLIDERS.map((s) => [s.key, s.def]),
);

const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** Drops default values and empty groups so the spec only holds real changes. */
export function cleanSpec(spec: EditSpec): EditSpec {
  const out: EditSpec = {};

  if (spec.trim) out.trim = spec.trim;
  if (spec.cut_silence) out.cut_silence = spec.cut_silence;
  if (spec.speed !== undefined && !same(spec.speed, 1)) out.speed = spec.speed;
  if (spec.reframe) out.reframe = spec.reframe;
  if (spec.denoise !== undefined && spec.denoise > 0) out.denoise = spec.denoise;

  if (spec.color) {
    const color: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(spec.color)) {
      if (k === 'lut') {
        if (v) color.lut = v as string;
      } else if (k === 'lut_strength') {
        // only meaningful together with a LUT
        if (spec.color.lut && !same(v as number, 1)) color.lut_strength = v as number;
      } else if (typeof v === 'number' && !same(v, COLOR_DEF[k] ?? 0)) {
        color[k] = v;
      }
    }
    if (Object.keys(color).length) out.color = color as ColorSpec;
  }

  if (spec.fade && (spec.fade.in > 0 || spec.fade.out > 0)) out.fade = spec.fade;
  if (spec.custom?.vf?.trim()) out.custom = spec.custom;
  if (spec.audio && (spec.audio.normalize || spec.audio.denoise)) {
    out.audio = {
      ...(spec.audio.normalize ? { normalize: true } : {}),
      ...(spec.audio.denoise ? { denoise: true } : {}),
    };
  }

  if (spec.ai) {
    const ai: NonNullable<EditSpec['ai']> = {};
    if (spec.ai.remove_bg) ai.remove_bg = spec.ai.remove_bg;
    if (spec.ai.glow) ai.glow = spec.ai.glow;
    if (spec.ai.relight) ai.relight = spec.ai.relight;
    if (spec.ai.captions) ai.captions = spec.ai.captions;
    if (Object.keys(ai).length) out.ai = ai;
  }
  return out;
}

export function isEmptySpec(spec: EditSpec): boolean {
  return Object.keys(cleanSpec(spec)).length === 0;
}

/** The video background (if one is chosen) with its position: x/y in 0..1 (0.5 = centred), zoom >= 1. */
export function videoBackground(
  spec: EditSpec,
): { video_id: string; x: number; y: number; zoom: number } | null {
  const bg = spec.ai?.remove_bg?.background;
  if (!bg || bg.kind !== 'video' || !bg.video_id) return null;
  return { video_id: bg.video_id, x: bg.x ?? 0.5, y: bg.y ?? 0.5, zoom: bg.zoom ?? 1 };
}

export function usesAI(spec: EditSpec): boolean {
  return !!spec.ai && Object.keys(spec.ai).length > 0;
}

/** Problems that would make the server reject the job (422) or that can never run. */
export function specProblems(spec: EditSpec, caps: EditorCapabilities | null, t: Tr): string[] {
  const problems: string[] = [];
  if (spec.trim && spec.trim.end <= spec.trim.start) problems.push(t('problems.trimEnd'));
  if (spec.ai?.remove_bg && spec.reframe?.mode === 'blur') {
    problems.push(t('problems.bgBlurReframe'));
  }
  const bg = spec.ai?.remove_bg?.background;
  if (bg?.kind === 'video' && !bg.video_id) problems.push(t('problems.bgChooseVideo'));
  if (usesAI(spec) && caps && !caps.gpu_online) {
    problems.push(t('problems.gpuOffline'));
  } else if (caps) {
    const names: Record<string, string> = {
      remove_bg: t('ai.removeBg'),
      glow: t('ai.rimGlow'),
      relight: t('ai.relight'),
      captions: t('ai.autoCaptions'),
    };
    for (const op of Object.keys(spec.ai ?? {})) {
      if (spec.ai?.[op as keyof NonNullable<EditSpec['ai']>] && !caps.gpu_caps.includes(op)) {
        problems.push(t('problems.opUnavailable', { name: names[op] ?? op }));
      }
    }
  }
  return problems;
}

/** Short human labels of the operations in a spec (for the Render summary). */
export function describeSpec(spec: EditSpec, t: Tr): string[] {
  const s = cleanSpec(spec);
  const out: string[] = [];
  if (s.trim) out.push(t('ops.trim', { start: s.trim.start.toFixed(1), end: s.trim.end.toFixed(1) }));
  if (s.cut_silence) out.push(t('ops.cutSilence'));
  if (s.speed) out.push(t('ops.speed', { speed: s.speed }));
  if (s.reframe) out.push(t('ops.reframe', { mode: t(`cut.reframeModes.${s.reframe.mode}`) }));
  if (s.denoise) out.push(t('ops.denoise'));
  if (s.color) {
    const n = Object.keys(s.color).filter((k) => k !== 'lut_strength').length;
    out.push(t('ops.colour', { count: n }));
  }
  if (s.fade) out.push(t('ops.fade'));
  if (s.audio?.normalize) out.push(t('ops.normalizeAudio'));
  if (s.audio?.denoise) out.push(t('ops.denoiseAudio'));
  if (s.ai?.remove_bg) out.push(t('ai.removeBg'));
  if (s.custom) out.push(s.custom.description ? t('ops.customWith', { description: s.custom.description }) : t('ops.custom'));
  if (s.ai?.glow) out.push(t('ai.rimGlow'));
  if (s.ai?.relight) out.push(t('ai.relight'));
  if (s.ai?.captions) out.push(t('ops.captions', { style: t(`ai.captionStyles.${s.ai.captions.style}`) }));
  return out;
}

/** USD as shown for OpenRouter spend (4 decimals, like the terex story engine). */
export function formatCost(usd: number): string {
  return '$' + usd.toFixed(4);
}

export function jobIsActive(job: EditJob): boolean {
  return job.status === 'queued' || job.status === 'running';
}
