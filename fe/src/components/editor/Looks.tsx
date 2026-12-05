'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Button from '@/components/ui/Button';
import { fieldClasses, labelClasses } from '@/components/ui/Input';
import { createLook, type ColorSpec, type EditSpec, type Look } from '@/lib/api';
import { cleanSpec } from '@/lib/editor';
import { cn } from '@/lib/utils';

/** The part of a spec that makes up a "look": the colour grade and the AI-written custom effect. */
export function lookOf(spec: EditSpec): { color?: ColorSpec; custom?: EditSpec['custom'] } {
  const s = cleanSpec(spec);
  return { color: s.color, custom: s.custom };
}

export function hasLook(spec: EditSpec): boolean {
  const l = lookOf(spec);
  return !!l.color || !!l.custom;
}

/** Applying a look replaces the colour grade and the custom effect of the current edit. */
export function applyLook(spec: EditSpec, look: Look): EditSpec {
  return { ...spec, color: look.color, custom: look.custom };
}

interface ChipsProps {
  looks: Look[];
  onApply: (look: Look) => void;
  onRemove: (look: Look) => void;
}

export function LookChips({ looks, onApply, onRemove }: ChipsProps) {
  const t = useTranslations('editor.looks');
  if (looks.length === 0) return null;
  return (
    <div>
      <p className={cn(labelClasses, 'mb-2')}>{t('myLooks')}</p>
      <div className="flex flex-wrap gap-1.5">
        {looks.map((l) => (
          <span key={l.id} className="inline-flex items-stretch border border-rule-2">
            <button
              type="button"
              title={l.description || (l.custom ? t('customEffect') : t('colourGrade'))}
              onClick={() => onApply(l)}
              className="h-8 px-3 text-xs text-ink-2 hover:text-ink hover:bg-paper-3 transition-colors duration-micro"
            >
              {l.name}
              {l.custom && <span className="sr-only">{', ' + t('customEffect')}</span>}
            </button>
            <button
              type="button"
              aria-label={t('removeLook', { name: l.name })}
              onClick={() => onRemove(l)}
              className="w-8 inline-flex items-center justify-center text-muted hover:text-error hover:bg-paper-3 border-l border-rule-2 transition-colors duration-micro"
            >
              <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

interface SaveProps {
  spec: EditSpec;
  onSaved: (look: Look) => void;
  className?: string;
}

/** Saves the current colour grade / custom effect under a name. */
export function SaveLook({ spec, onSaved, className }: SaveProps) {
  const t = useTranslations('editor.looks');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!hasLook(spec)) return null;

  async function save() {
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    setError('');
    try {
      const l = lookOf(spec);
      const look = await createLook({
        name: n,
        description: l.custom?.description,
        color: l.color,
        custom: l.custom,
      });
      onSaved(look);
      setOpen(false);
      setName('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} className={className}>
        {t('saveAsLook')}
      </Button>
    );
  }

  return (
    <div className={cn('flex w-full flex-col gap-1.5', className)}>
      <div className="flex items-center gap-1.5">
        <input
          autoFocus
          value={name}
          maxLength={60}
          placeholder={t('lookName')}
          aria-label={t('lookName')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
            if (e.key === 'Escape') setOpen(false);
          }}
          className={cn(fieldClasses, 'h-8 min-w-0 flex-1')}
        />
        <Button size="sm" variant="secondary" disabled={busy || !name.trim()} onClick={() => void save()}>
          {busy ? t('saving') : t('save')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t('cancel')}
        </Button>
      </div>
      {error && (
        <p className="text-xs text-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
