'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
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
      <p className="text-xs font-medium text-text-secondary tracking-wide mb-2">{t('myLooks')}</p>
      <div className="flex flex-wrap gap-1.5">
        {looks.map((l) => (
          <span
            key={l.id}
            className="inline-flex items-stretch rounded-standard border border-border-subtle overflow-hidden"
          >
            <button
              type="button"
              title={l.description || (l.custom ? t('customEffect') : t('colourGrade'))}
              onClick={() => onApply(l)}
              className="text-xs px-2.5 py-1 text-text-helper hover:text-text-secondary hover:bg-[rgba(178,182,189,0.06)] transition-colors"
            >
              {l.name}
              {l.custom ? ' ✦' : ''}
            </button>
            <button
              type="button"
              aria-label={t('removeLook', { name: l.name })}
              onClick={() => onRemove(l)}
              className="px-1.5 text-xs text-text-helper hover:text-[#f87171] border-l border-border-subtle transition-colors"
            >
              {'×'}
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
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'text-xs px-2.5 py-1 rounded-standard border border-border-subtle text-text-helper hover:text-text-secondary hover:border-[rgba(178,182,189,0.65)] transition-colors',
          className,
        )}
      >
        {t('saveAsLook')}
      </button>
    );
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex items-center gap-1.5">
        <input
          autoFocus
          value={name}
          maxLength={60}
          placeholder={t('lookName')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
            if (e.key === 'Escape') setOpen(false);
          }}
          className="min-w-0 flex-1 rounded-standard border border-border-subtle bg-surface-darkest px-2 py-1 text-xs text-text-light focus:outline-none focus:border-action-blue"
        />
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() => void save()}
          className="text-xs px-2.5 py-1 rounded-standard border border-border-subtle text-text-secondary hover:border-[rgba(178,182,189,0.65)] disabled:opacity-50"
        >
          {busy ? t('saving') : t('save')}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-xs px-2 py-1 text-text-helper hover:text-text-secondary"
        >
          {t('cancel')}
        </button>
      </div>
      {error && <p className="text-xs text-[#f87171]">{error}</p>}
    </div>
  );
}
