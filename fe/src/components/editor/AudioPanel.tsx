'use client';

import Slider, { Toggle } from './Slider';
import type { EditSpec } from '@/lib/api';

interface Props {
  spec: EditSpec;
  onChange: (spec: EditSpec) => void;
}

export default function AudioPanel({ spec, onChange }: Props) {
  const audio = spec.audio ?? {};
  const fade = spec.fade ?? { in: 0, out: 0 };
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-helper">Audio</h3>
        <Toggle
          label="Normalize loudness"
          hint="Targets −14 LUFS, the level TikTok and YouTube play back at."
          checked={!!audio.normalize}
          onChange={(v) => onChange({ ...spec, audio: { ...audio, normalize: v } })}
        />
        <Toggle
          label="Reduce background noise"
          checked={!!audio.denoise}
          onChange={(v) => onChange({ ...spec, audio: { ...audio, denoise: v } })}
        />
      </section>
      <section className="flex flex-col gap-3.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-helper">Fade</h3>
        <Slider
          label="Fade in"
          value={fade.in}
          min={0}
          max={3}
          step={0.1}
          def={0}
          format={(v) => `${v.toFixed(1)} s`}
          onChange={(v) => onChange({ ...spec, fade: { ...fade, in: v } })}
        />
        <Slider
          label="Fade out"
          value={fade.out}
          min={0}
          max={3}
          step={0.1}
          def={0}
          format={(v) => `${v.toFixed(1)} s`}
          onChange={(v) => onChange({ ...spec, fade: { ...fade, out: v } })}
        />
      </section>
    </div>
  );
}
