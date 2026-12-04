'use client';

/*
 * "Who can view this video" dropdown. A native <select> cannot show a hover prompt on a
 * disabled option (Chrome ignores option titles in the popup), but the guidelines require
 * "Only me" to explain why it is disabled when Branded content is selected.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { usePrivacyLabel } from '@/lib/privacy';

interface PrivacySelectProps {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Options that cannot be chosen right now, with the reason shown on hover. */
  disabledReasons?: Record<string, string>;
  placeholder?: string;
}

export default function PrivacySelect({
  label,
  value,
  options,
  onChange,
  disabled,
  disabledReasons = {},
  placeholder,
}: PrivacySelectProps) {
  const t = useTranslations('scheduleList.privacySelect');
  const privacyLabel = usePrivacyLabel();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [hovered, setHovered] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  function openList() {
    if (disabled) return;
    setActive(Math.max(0, options.indexOf(value)));
    setOpen(true);
  }

  function choose(opt: string) {
    if (disabledReasons[opt]) return;
    onChange(opt);
    setOpen(false);
  }

  function step(from: number, dir: 1 | -1) {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) {
      if (!disabledReasons[options[i]]) return i;
    }
    return from;
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => step(a, e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (active >= 0) choose(options[active]);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        data-value={value}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        className={`w-full flex items-center justify-between text-left bg-surface-darkest text-sm border rounded-comfortable px-[11px] py-[11px] outline-none transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed ${
          open ? 'border-action-blue' : 'border-[rgb(97,104,117)] focus:border-action-blue'
        } ${value ? 'text-text-light' : 'text-text-secondary'}`}
      >
        <span>{value ? privacyLabel(value) : placeholder ?? t('placeholder')}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M3 4.5L6 7.5L9 4.5" stroke="#b2b6bd" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute z-20 mt-1 w-full rounded-comfortable border border-border-subtle bg-surface-dark py-1 shadow-lg"
        >
          {options.map((opt, i) => {
            const reason = disabledReasons[opt];
            return (
              <li
                key={opt}
                role="option"
                aria-selected={opt === value}
                aria-disabled={reason ? true : undefined}
                onMouseEnter={() => { setHovered(opt); if (!reason) setActive(i); }}
                onMouseLeave={() => setHovered(null)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(opt)}
                className={`relative px-[11px] py-2 text-sm ${
                  reason
                    ? 'text-text-helper opacity-60 cursor-not-allowed'
                    : `cursor-pointer text-text-light ${i === active ? 'bg-[rgba(16,96,255,0.18)]' : ''}`
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  {privacyLabel(opt)}
                  {opt === value && <span className="text-xs text-text-helper">{t('selected')}</span>}
                </span>
                {reason && hovered === opt && (
                  <span
                    role="tooltip"
                    className="absolute left-24 top-1/2 -translate-y-1/2 z-30 rounded-standard border border-border-subtle bg-surface-darkest px-2 py-1 text-xs text-text-light shadow-lg whitespace-nowrap"
                  >
                    {reason}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
