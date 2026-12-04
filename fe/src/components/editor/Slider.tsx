'use client';

import { useTranslations } from 'next-intl';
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
  const changed = Math.abs(value - def) > 1e-6;
  return (
    <div className={cn('flex flex-col gap-1', disabled && 'opacity-50 pointer-events-none')}>
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => onChange(def)}
          title={t('reset')}
          className={cn(
            'text-xs tracking-wide text-left transition-colors',
            changed ? 'text-text-light' : 'text-text-secondary',
          )}
        >
          {label}
        </button>
        <span className={cn('text-xs tabular-nums', changed ? 'text-[#5b8fff]' : 'text-text-helper')}>
          {format ? format(value) : value.toFixed(2)}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full h-1 accent-action-blue cursor-pointer"
      />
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
        className="mt-0.5 accent-action-blue"
      />
      <span>
        <span className="text-sm text-text-light">{label}</span>
        {hint && <span className="block text-xs text-text-helper mt-0.5">{hint}</span>}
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
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <label className="text-xs font-medium text-text-secondary tracking-wide">{label}</label>}
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'w-full bg-surface-darkest text-text-light text-sm',
          'border border-[rgb(97,104,117)] rounded-comfortable px-[11px] py-[9px] outline-none',
          'focus:border-action-blue focus:ring-1 focus:ring-action-blue/20',
          disabled && 'opacity-50 cursor-not-allowed',
        )}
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
