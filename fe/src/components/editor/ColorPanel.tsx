'use client';

import { useTranslations } from 'next-intl';
import Button from '@/components/ui/Button';
import { labelClasses } from '@/components/ui/Input';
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
          <p className={cn(labelClasses, 'mb-2')}>{t('presets')}</p>
          <div className="flex flex-wrap gap-1.5">
            {caps.presets.map((p) => {
              const active = JSON.stringify(cleanSpec({ color: p.color }).color ?? {}) === currentKey;
              return (
                <button
                  key={p.id}
                  type="button"
                  title={p.description}
                  aria-pressed={active}
                  onClick={() => setColor({ ...p.color })}
                  className={cn(
                    'h-8 px-3 text-xs border transition-colors duration-micro',
                    active
                      ? 'border-accent text-ink bg-paper-3'
                      : 'border-rule-2 text-ink-2 hover:text-ink hover:bg-paper-3',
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

      <div className="flex flex-wrap items-start gap-2 border-t border-rule pt-4">
        <Button
          size="sm"
          variant="secondary"
          disabled={currentKey === '{}'}
          onClick={() => {
            const { color: _drop, ...rest } = spec;
            void _drop;
            onChange(rest);
          }}
        >
          {t('reset')}
        </Button>
        <SaveLook spec={spec} onSaved={onLookSaved} />
      </div>
    </div>
  );
}
