'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { fieldClasses, labelClasses } from '@/components/ui/Input';
import { cn } from '@/lib/utils';

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  def: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  disabled?: boolean;
}

// The native range stays the control (keyboard, screen readers); it is drawn transparent over
// a 2px rule-2 track whose azure fill moves by scaleX. The track is inset by half the 14px thumb
// so the fill ends under the thumb's centre.
const rangeClasses =
  'relative block w-full h-6 m-0 bg-transparent appearance-none cursor-pointer ' +
  '[&::-webkit-slider-runnable-track]:h-6 [&::-webkit-slider-runnable-track]:bg-transparent ' +
  '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 ' +
  '[&::-webkit-slider-thumb]:mt-[5px] [&::-webkit-slider-thumb]:bg-ink [&::-webkit-slider-thumb]:border-0 ' +
  '[&::-webkit-slider-thumb]:rounded-none [&::-webkit-slider-thumb]:transition-colors [&::-webkit-slider-thumb]:duration-micro ' +
  'hover:[&::-webkit-slider-thumb]:bg-accent active:[&::-webkit-slider-thumb]:bg-accent ' +
  '[&::-moz-range-track]:h-6 [&::-moz-range-track]:bg-transparent ' +
  '[&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:bg-ink [&::-moz-range-thumb]:border-0 ' +
  '[&::-moz-range-thumb]:rounded-none hover:[&::-moz-range-thumb]:bg-accent active:[&::-moz-range-thumb]:bg-accent ' +
  'disabled:cursor-not-allowed';

export default function Slider({
  label,
  value,
  min,
  max,
  step,
  def,
  onChange,
  format,
  disabled,
}: SliderProps) {
  const t = useTranslations('editor.slider');
  const id = useId();
  const changed = Math.abs(value - def) > 1e-6;
  const shown = format ? format(value) : value.toFixed(2);
  const ratio = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  return (
    <div className={cn('flex flex-col gap-1', disabled && 'opacity-50 pointer-events-none')}>
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onChange(def)}
          title={t('reset')}
          aria-describedby={id}
          className={cn(
            'text-xs text-left transition-colors duration-micro hover:text-ink',
            changed ? 'text-ink' : 'text-muted',
          )}
        >
          {label}
        </button>
        <span id={id} className={cn('text-xs tabular-nums', changed ? 'text-ink' : 'text-muted')}>
          {shown}
        </span>
      </div>
      <div className="relative">
        <div aria-hidden="true" className="absolute inset-x-[7px] top-1/2 -translate-y-1/2 h-0.5 bg-rule-2">
          <div
            className="h-full bg-accent origin-left transition-transform duration-micro ease-out motion-reduce:transition-none"
            style={{ transform: `scaleX(${ratio})` }}
          />
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={label}
          aria-valuetext={shown}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          className={rangeClasses}
        />
      </div>
    </div>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  return (
    <label className="flex items-start gap-2.5 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-accent cursor-pointer"
      />
      <span>
        <span className="text-sm text-ink">{label}</span>
        {hint && <span className="block text-xs text-muted mt-0.5">{hint}</span>}
      </span>
    </label>
  );
}

export function Select({
  label,
  value,
  onChange,
  options,
  disabled,
  id,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
  id?: string;
}) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      {label && (
        <label htmlFor={fieldId} className={labelClasses}>
          {label}
        </label>
      )}
      <select
        id={fieldId}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(fieldClasses, 'cursor-pointer')}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
