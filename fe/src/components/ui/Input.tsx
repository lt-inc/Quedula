'use client';

import React, { useId } from 'react';
import { cn } from '@/lib/utils';

/** Shared field look: square, on the paper, a 1px muted edge, azure on focus. Use for selects too. */
export const fieldClasses =
  'w-full bg-paper text-ink text-sm border border-rule-2 rounded-card px-3 py-2.5 outline-none ' +
  'placeholder:text-muted hover:border-muted focus-visible:border-accent focus-visible:outline-none ' +
  'transition-colors duration-micro ease-out ' +
  'disabled:opacity-50 disabled:cursor-not-allowed aria-[invalid=true]:border-error';

export const labelClasses = 'text-sm font-medium text-ink-2';

interface InputProps {
  label?: string;
  placeholder?: string;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  type?: string;
  required?: boolean;
  disabled?: boolean;
  multiline?: boolean;
  rows?: number;
  hint?: string;
  error?: string;
  className?: string;
  name?: string;
  min?: string;
  autoComplete?: string;
  id?: string;
}

export default function Input({
  label,
  placeholder,
  value,
  onChange,
  type = 'text',
  required,
  disabled,
  multiline,
  rows = 3,
  hint,
  error,
  className,
  name,
  min,
  autoComplete,
  id,
}: InputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const describedBy = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;
  const classes = cn(fieldClasses, className);

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={fieldId} className={labelClasses}>
          {label}
          {required && <span className="text-error ml-0.5" aria-hidden="true">*</span>}
        </label>
      )}
      {multiline ? (
        <textarea
          id={fieldId}
          name={name}
          value={value}
          onChange={onChange as React.ChangeEventHandler<HTMLTextAreaElement>}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          rows={rows}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(classes, 'resize-y leading-relaxed')}
        />
      ) : (
        <input
          id={fieldId}
          name={name}
          type={type}
          value={value}
          onChange={onChange as React.ChangeEventHandler<HTMLInputElement>}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          min={min}
          autoComplete={autoComplete}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={classes}
        />
      )}
      {hint && !error && (
        <p id={`${fieldId}-hint`} className="text-xs text-muted">{hint}</p>
      )}
      {error && (
        <p id={`${fieldId}-error`} className="text-xs text-error" role="alert">{error}</p>
      )}
    </div>
  );
}
