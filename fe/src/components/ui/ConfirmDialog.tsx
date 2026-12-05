'use client';

import React, { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import Button from './Button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger paints the confirm button as destructive. */
  tone?: 'default' | 'danger';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}

/**
 * A modal confirmation on the native <dialog>: focus is trapped, Esc and a click on the
 * backdrop cancel, focus returns to the opener on close.
 */
export default function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  loading = false,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  const t = useTranslations('ui');
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!loading) onCancel();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !loading) onCancel();
      }}
      className="bg-paper-3 text-ink shadow-card p-0 w-[min(32rem,calc(100%-2rem))]"
    >
      <div className="p-6 flex flex-col gap-4">
        <h2 className="text-xl text-ink">{title}</h2>
        {body && <div className="text-sm text-ink-2">{body}</div>}
        {children}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            {cancelLabel ?? t('cancel')}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel ?? t('confirm')}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
