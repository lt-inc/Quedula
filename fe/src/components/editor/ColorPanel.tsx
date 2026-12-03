'use client';

import { useTranslations } from 'next-intl';
import Button from '@/components/ui/Button';
import Slider, { Select } from './Slider';
import type { ColorSpec, EditSpec, EditorCapabilities, Look } from '@/lib/api';
import { LookChips, SaveLook } from './Looks';
import { COLOR_SLIDERS, cleanSpec } from '@/lib/editor';
import { cn } from '@/lib/utils';

interface Props {
  spec: EditSpec;
  caps: EditorCapabilities | null;
  looks: Look[];
  onApplyLook: (look: Look) => void;
  onLookSaved: (look: Look) => void;
  onRemoveLook: (look: Look) => void;
  onChange: (spec: EditSpec) => void;
}

export default function ColorPanel({ spec, caps, looks, onApplyLook, onLookSaved, onRemoveLook, onChange }: Props) {
  const t = useTranslations('editor.color');
  const color: ColorSpec = spec.color ?? {};

  const setColor = (next: ColorSpec) => onChange({ ...spec, color: next });
  const currentKey = JSON.stringify(cleanSpec(spec).color ?? {});

  return (
    <div className="flex flex-col gap-5">
      <LookChips looks={looks} onApply={onApplyLook} onRemove={onRemoveLook} />
      {caps && caps.presets.length > 0 && (
        <div>
          <p className="text-xs font-medium text-text-secondary tracking-wide mb-2">{t('presets')}</p>
          <div className="flex flex-wrap gap-1.5">
            {caps.presets.map((p) => {
              const active = JSON.stringify(cleanSpec({ color: p.color }).color ?? {}) === currentKey;
              return (
                <button
                  key={p.id}
                  type="button"
                  title={p.description}
                  onClick={() => setColor({ ...p.color })}
                  className={cn(
                    'text-xs px-2.5 py-1 rounded-standard border transition-colors',
                    active
                      ? 'border-action-blue text-text-light bg-[rgba(16,96,255,0.12)]'
                      : 'border-border-subtle text-text-helper hover:text-text-secondary hover:border-[rgba(178,182,189,0.65)]',
                  )}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {caps && caps.luts.length > 0 && (
        <div className="flex flex-col gap-3">
          <Select
            label={t('lut')}
            value={color.lut ?? ''}
            onChange={(v) => setColor({ ...color, lut: v })}
            options={[{ value: '', label: t('none') }, ...caps.luts.map((l) => ({ value: l.id, label: l.name }))]}
          />
          {color.lut && (
            <Slider
              label={t('lutStrength')}
              value={color.lut_strength ?? 1}
              min={0}
              max={1}
              step={0.01}
              def={1}
              onChange={(v) => setColor({ ...color, lut_strength: v })}
            />
          )}
        </div>
      )}

      <div className="flex flex-col gap-3.5">
        {COLOR_SLIDERS.map((s) => (
          <Slider
            key={s.key}
            label={t(`sliders.${s.key}`)}
            value={color[s.key] ?? s.def}
            min={s.min}
            max={s.max}
            step={s.step}
            def={s.def}
            onChange={(v) => setColor({ ...color, [s.key]: v })}
          />
        ))}
      </div>

      <div>
        <Button
          size="sm"
          variant="primary"
          disabled={currentKey === '{}'}
          onClick={() => {
            const { color: _drop, ...rest } = spec;
            void _drop;
            onChange(rest);
          }}
        >
          {t('reset')}
        </Button>
      </div>

      <SaveLook spec={spec} onSaved={onLookSaved} />
    </div>
  );
}
