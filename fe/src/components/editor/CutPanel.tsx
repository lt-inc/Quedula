'use client';

import { useTranslations } from 'next-intl';
import Button from '@/components/ui/Button';
import Slider, { Select, Toggle } from './Slider';
import type { EditSpec, ReframeMode } from '@/lib/api';

interface Props {
  spec: EditSpec;
  duration: number;
  getPlayhead: () => number;
  onChange: (spec: EditSpec) => void;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function NumField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 flex-1 min-w-0">
      <label className="text-xs font-medium text-text-secondary tracking-wide">{label}</label>
      <input
        type="number"
        step={0.1}
        min={0}
        value={value}
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          if (!Number.isNaN(n)) onChange(n);
        }}
        className="w-full bg-surface-darkest text-text-light text-sm border border-[rgb(97,104,117)] rounded-comfortable px-[11px] py-[9px] outline-none focus:border-action-blue focus:ring-1 focus:ring-action-blue/20"
      />
    </div>
  );
}

export default function CutPanel({ spec, duration, getPlayhead, onChange }: Props) {
  const t = useTranslations('editor.cut');
  const start = spec.trim?.start ?? 0;
  const end = spec.trim?.end ?? duration;

  function setTrim(s: number, e: number) {
    const full = s <= 0.05 && e >= duration - 0.05;
    if (full) {
      const { trim: _drop, ...rest } = spec;
      void _drop;
      onChange(rest);
    } else {
      onChange({ ...spec, trim: { start: s, end: e } });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-helper">{t('trim')}</h3>
        <div className="flex gap-3">
          <NumField label={t('startS')} value={round1(start)} onChange={(v) => setTrim(v, end)} />
          <NumField label={t('endS')} value={round1(end)} onChange={(v) => setTrim(start, v)} />
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => setTrim(round1(getPlayhead()), end)}>
            {t('startPlayhead')}
          </Button>
          <Button size="sm" onClick={() => setTrim(start, round1(getPlayhead()))}>
            {t('endPlayhead')}
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-helper">{t('silenceSpeed')}</h3>
        <Toggle
          label={t('cutSilences')}
          hint={t('cutSilencesHint')}
          checked={!!spec.cut_silence}
          onChange={(on) => {
            if (on) onChange({ ...spec, cut_silence: { threshold_db: -35, min_silence: 0.4 } });
            else {
              const { cut_silence: _drop, ...rest } = spec;
              void _drop;
              onChange(rest);
            }
          }}
        />
        {spec.cut_silence && (
          <>
            <Slider
              label={t('threshold')}
              value={spec.cut_silence.threshold_db}
              min={-60}
              max={-15}
              step={1}
              def={-35}
              format={(v) => t('db', { value: v })}
              onChange={(v) => onChange({ ...spec, cut_silence: { ...spec.cut_silence!, threshold_db: v } })}
            />
            <Slider
              label={t('minSilence')}
              value={spec.cut_silence.min_silence}
              min={0.15}
              max={2}
              step={0.05}
              def={0.4}
              format={(v) => t('seconds', { value: v.toFixed(2) })}
              onChange={(v) => onChange({ ...spec, cut_silence: { ...spec.cut_silence!, min_silence: v } })}
            />
          </>
        )}
        <Slider
          label={t('speed')}
          value={spec.speed ?? 1}
          min={0.5}
          max={2}
          step={0.05}
          def={1}
          format={(v) => `×${v.toFixed(2)}`}
          onChange={(v) => onChange({ ...spec, speed: v })}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-helper">{t('frame')}</h3>
        <Select
          label={t('reframe')}
          value={spec.reframe?.mode ?? ''}
          onChange={(v) => {
            if (!v) {
              const { reframe: _drop, ...rest } = spec;
              void _drop;
              onChange(rest);
            } else {
              onChange({ ...spec, reframe: { mode: v as ReframeMode } });
            }
          }}
          options={[
            { value: '', label: t('reframeModes.keep') },
            { value: 'blur', label: t('reframeModes.blur') },
            { value: 'crop', label: t('reframeModes.crop') },
            { value: 'fit', label: t('reframeModes.fit') },
          ]}
        />
        <Slider
          label={t('denoise')}
          value={spec.denoise ?? 0}
          min={0}
          max={1}
          step={0.01}
          def={0}
          onChange={(v) => onChange({ ...spec, denoise: v })}
        />
      </section>
    </div>
  );
}
