'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

type Tone = 'ok' | 'error' | 'info';
interface ToastItem {
  id: number;
  tone: Tone;
  text: string;
}

interface ToastApi {
  /** Shows a short message in the corner; errors stay until closed, the rest leave after 5s. */
  toast: (text: string, tone?: Tone) => void;
}

const ToastContext = createContext<ToastApi>({ toast: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const t = useTranslations('ui');

  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const toast = useCallback((text: string, tone: Tone = 'ok') => {
    const id = next.current++;
    setItems((xs) => [...xs.slice(-3), { id, tone, text }]);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div aria-live="polite" className="fixed bottom-4 right-4 z-toast flex flex-col gap-2 w-[min(24rem,calc(100%-2rem))]">
        {items.map((item) => (
          <ToastView key={item.id} item={item} onClose={() => dismiss(item.id)} closeLabel={t('close')} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastView({ item, onClose, closeLabel }: { item: ToastItem; onClose: () => void; closeLabel: string }) {
  useEffect(() => {
    if (item.tone === 'error') return;
    const h = setTimeout(onClose, 5000);
    return () => clearTimeout(h);
  }, [item.tone, onClose]);

  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'settle bg-paper-3 rounded-card shadow-card px-4 py-3 flex items-start gap-3 text-sm',
        item.tone === 'error' ? 'text-error' : item.tone === 'ok' ? 'text-success' : 'text-ink',
      )}
    >
      <p className="flex-1 min-w-0">{item.text}</p>
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        className="shrink-0 -m-1 p-1 text-muted hover:text-ink transition-colors duration-micro"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
          <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
