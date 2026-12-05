'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

interface HelpTipProps {
  children: React.ReactNode;
  /** Accessible name for the trigger; defaults to "More about this". */
  label?: string;
}

/**
 * A small "?" next to a control. Opens on hover or focus, pins on click, closes on Esc or a click outside.
 */
export default function HelpTip({ children, label }: HelpTipProps) {
  const t = useTranslations('ui');
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const open = hover || pinned;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHover(false);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setPinned(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  return (
    <span
      ref={root}
      className="relative inline-flex align-middle"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button
        type="button"
        aria-label={label ?? t('help')}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setPinned((p) => !p)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-rule-2 text-xs text-muted hover:text-ink hover:border-muted transition-colors duration-micro"
      >
        ?
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="absolute left-0 top-full mt-2 z-tooltip w-72 bg-paper-3 shadow-card p-3 text-xs text-ink-2 leading-relaxed"
        >
          {children}
        </span>
      )}
    </span>
  );
}
