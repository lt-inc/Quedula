'use client';

import Badge from '@/components/ui/Badge';
import Slider, { Select, Toggle } from './Slider';
import type { CaptionStyle, EditSpec, RelightDirection } from '@/lib/api';

interface Props {
  spec: EditSpec;
  gpuOnline: boolean | null;
  gpuCaps: string[] | null;
  onChange: (spec: EditSpec) => void;
}

const LANGS = [
  { value: 'auto', label: 'Auto-detect' },
  { value: 'ru', label: 'Russian' },
  { value: 'en', label: 'English' },
  { value: 'uk', label: 'Ukrainian' },
  { value: 'es', label: 'Spanish' },
  { value: 'de', label: 'German' },
  { value: 'fr', label: 'French' },
];

function setAi(spec: EditSpec, patch: NonNullable<EditSpec['ai']>, drop?: keyof NonNullable<EditSpec['ai']>) {
  const ai = { ...(spec.ai ?? {}), ...patch };
  if (drop) delete ai[drop];
  return { ...spec, ai };
}

export default function AiPanel({ spec, gpuOnline, gpuCaps, onChange }: Props) {
  const ai = spec.ai ?? {};
  // Only meaningful while the worker is online: it announces what it can actually run.
  const missing = (op: string) => !!gpuOnline && gpuCaps !== null && !gpuCaps.includes(op);
  const unavailable = ' Unavailable: the GPU worker has no model for this installed.';
  const bg = ai.remove_bg?.background;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="text-xs text-text-helper">Runs on the home GPU worker.</p>
        {gpuOnline === null ? null : gpuOnline ? (
          <Badge status="published" label="GPU online" />
        ) : (
          <Badge status="failed" label="GPU offline" />
        )}
      </div>

      <section className="flex flex-col gap-3">
        <Toggle
          label="Remove background"
          hint={
            'Cuts out the subject and puts it on a solid colour or a blurred copy of the scene.' +
            (missing('remove_bg') ? unavailable : '')
          }
          checked={!!ai.remove_bg}
          onChange={(on) =>
            onChange(
              on
                ? setAi(spec, { remove_bg: { background: { kind: 'color', color: '#00b140' } } })
                : setAi(spec, {}, 'remove_bg'),
            )
          }
        />
        {bg && (
          <>
            <Select
              label="Background"
              value={bg.kind}
              onChange={(k) =>
                onChange(
                  setAi(spec, {
                    remove_bg: {
                      background:
                        k === 'blur' ? { kind: 'blur', radius: 25 } : { kind: 'color', color: '#00b140' },
                    },
                  }),
                )
              }
              options={[
                { value: 'color', label: 'Solid colour' },
                { value: 'blur', label: 'Blur' },
              ]}
            />
            {bg.kind === 'color' ? (
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  value={bg.color}
                  onChange={(e) =>
                    onChange(setAi(spec, { remove_bg: { background: { kind: 'color', color: e.target.value } } }))
                  }
                  className="h-9 w-12 bg-transparent border border-[rgb(97,104,117)] rounded-comfortable cursor-pointer"
                />
                <span className="text-xs text-text-helper tabular-nums">{bg.color}</span>
              </div>
            ) : (
              <Slider
                label="Blur radius"
                value={bg.radius}
                min={5}
                max={60}
                step={1}
                def={25}
                format={(v) => `${v}`}
                onChange={(v) =>
                  onChange(setAi(spec, { remove_bg: { background: { kind: 'blur', radius: v } } }))
                }
              />
            )}
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <Toggle
          label="Rim glow"
          hint={
            'A coloured glow around the outline of the person.' + (missing('glow') ? unavailable : '')
          }
          checked={!!ai.glow}
          onChange={(on) =>
            onChange(
              on
                ? setAi(spec, { glow: { color: '#ffb43c', intensity: 0.8, size: 18 } })
                : setAi(spec, {}, 'glow'),
            )
          }
        />
        {ai.glow && (
          <>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={ai.glow.color}
                onChange={(e) => onChange(setAi(spec, { glow: { ...ai.glow!, color: e.target.value } }))}
                className="h-9 w-12 bg-transparent border border-[rgb(97,104,117)] rounded-comfortable cursor-pointer"
              />
              <span className="text-xs text-text-helper tabular-nums">{ai.glow.color}</span>
            </div>
            <Slider
              label="Glow intensity"
              value={ai.glow.intensity}
              min={0.05}
              max={1}
              step={0.01}
              def={0.8}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onChange(setAi(spec, { glow: { ...ai.glow!, intensity: v } }))}
            />
            <Slider
              label="Glow size"
              value={ai.glow.size}
              min={2}
              max={60}
              step={1}
              def={18}
              format={(v) => `${v}`}
              onChange={(v) => onChange(setAi(spec, { glow: { ...ai.glow!, size: v } }))}
            />
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <Toggle
          label="Relight"
          hint={
            'Adds a directional light using depth estimation. Subtle by design.' +
            (missing('relight') ? unavailable : '')
          }
          checked={!!ai.relight}
          onChange={(on) =>
            onChange(
              on
                ? setAi(spec, { relight: { direction: 'left', intensity: 0.6, warmth: 0 } })
                : setAi(spec, {}, 'relight'),
            )
          }
        />
        {ai.relight && (
          <>
            <Select
              label="Light direction"
              value={ai.relight.direction}
              onChange={(v) => onChange(setAi(spec, { relight: { ...ai.relight!, direction: v as RelightDirection } }))}
              options={[
                { value: 'left', label: 'From the left' },
                { value: 'right', label: 'From the right' },
                { value: 'top', label: 'From above' },
                { value: 'bottom', label: 'From below' },
                { value: 'front', label: 'Front' },
              ]}
            />
            <Slider
              label="Intensity"
              value={ai.relight.intensity}
              min={0}
              max={1}
              step={0.01}
              def={0.6}
              onChange={(v) => onChange(setAi(spec, { relight: { ...ai.relight!, intensity: v } }))}
            />
            <Slider
              label="Warmth"
              value={ai.relight.warmth}
              min={-1}
              max={1}
              step={0.01}
              def={0}
              onChange={(v) => onChange(setAi(spec, { relight: { ...ai.relight!, warmth: v } }))}
            />
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <Toggle
          label="Auto captions"
          hint={
            'Transcribes speech with Whisper and burns subtitles into the video.' +
            (missing('captions') ? unavailable : '')
          }
          checked={!!ai.captions}
          onChange={(on) =>
            onChange(
              on
                ? setAi(spec, { captions: { language: 'auto', style: 'bold' } })
                : setAi(spec, {}, 'captions'),
            )
          }
        />
        {ai.captions && (
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Style"
              value={ai.captions.style}
              onChange={(v) => onChange(setAi(spec, { captions: { ...ai.captions!, style: v as CaptionStyle } }))}
              options={[
                { value: 'classic', label: 'Classic' },
                { value: 'bold', label: 'Bold' },
                { value: 'karaoke', label: 'Karaoke' },
              ]}
            />
            <Select
              label="Language"
              value={ai.captions.language}
              onChange={(v) => onChange(setAi(spec, { captions: { ...ai.captions!, language: v } }))}
              options={LANGS}
            />
          </div>
        )}
      </section>
    </div>
  );
}
