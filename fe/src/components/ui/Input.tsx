'use client';

import React from 'react';
import { cn } from '@/lib/utils';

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
}: InputProps) {
  const inputBase = cn(
    'w-full bg-surface-darkest text-text-light text-sm',
    'border border-[rgb(97,104,117)] rounded-comfortable',
    'px-[11px] py-[11px] outline-none',
    'placeholder:text-text-helper',
    'focus:border-action-blue focus:ring-1 focus:ring-action-blue/20',
    'transition-colors duration-150',
    disabled && 'opacity-50 cursor-not-allowed',
    error && 'border-[#f05252] focus:border-[#f05252] focus:ring-[#f05252]/20',
    className,
  );

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label className="text-xs font-medium text-text-secondary tracking-wide">
          {label}
          {required && <span className="text-[#f05252] ml-0.5">*</span>}
        </label>
      )}
      {multiline ? (
        <textarea
          name={name}
          value={value}
          onChange={onChange as React.ChangeEventHandler<HTMLTextAreaElement>}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          rows={rows}
          className={cn(inputBase, 'resize-none leading-relaxed')}
        />
      ) : (
        <input
          name={name}
          type={type}
          value={value}
          onChange={onChange as React.ChangeEventHandler<HTMLInputElement>}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          min={min}
          className={inputBase}
        />
      )}
      {hint && !error && (
        <p className="text-xs text-text-helper">{hint}</p>
      )}
      {error && (
        <p className="text-xs text-[#f05252]">{error}</p>
      )}
    </div>
  );
}
