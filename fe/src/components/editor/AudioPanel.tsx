'use client';

import { useTranslations } from 'next-intl';
import Slider, { Toggle } from './Slider';
import type { EditSpec } from '@/lib/api';

interface Props {
  spec: EditSpec;
  onChange: (spec: EditSpec) => void;
}

export default function AudioPanel({ spec, onChange }: Props) {
  const t = useTranslations('editor.audio');
  const audio = spec.audio ?? {};
  const fade = spec.fade ?? { in: 0, out: 0 };
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-helper">{t('audio')}</h3>
        <Toggle
          label={t('normalize')}
          hint={t('normalizeHint')}
          checked={!!audio.normalize}
          onChange={(v) => onChange({ ...spec, audio: { ...audio, normalize: v } })}
        />
        <Toggle
          label={t('reduceNoise')}
          checked={!!audio.denoise}
          onChange={(v) => onChange({ ...spec, audio: { ...audio, denoise: v } })}
        />
      </section>
      <section className="flex flex-col gap-3.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-helper">{t('fade')}</h3>
        <Slider
          label={t('fadeIn')}
          value={fade.in}
          min={0}
          max={3}
          step={0.1}
          def={0}
          format={(v) => t('seconds', { value: v.toFixed(1) })}
          onChange={(v) => onChange({ ...spec, fade: { ...fade, in: v } })}
        />
        <Slider
          label={t('fadeOut')}
          value={fade.out}
          min={0}
          max={3}
          step={0.1}
          def={0}
          format={(v) => t('seconds', { value: v.toFixed(1) })}
          onChange={(v) => onChange({ ...spec, fade: { ...fade, out: v } })}
        />
      </section>
    </div>
  );
}
