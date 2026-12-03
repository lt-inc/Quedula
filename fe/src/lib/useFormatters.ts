'use client';

import { useLocale, useTranslations } from 'next-intl';

/** Locale-aware byte size and date formatters (the plain ones in utils.ts are English-only). */
export function useFormatters() {
  const locale = useLocale();
  const t = useTranslations('videoFormat.units');

  function formatBytes(bytes: number): string {
    const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    if (bytes === 0) return `0 ${t('b')}`;
    const k = 1024;
    const units = ['b', 'kb', 'mb', 'gb'] as const;
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), units.length - 1);
    return `${nf.format(bytes / Math.pow(k, i))} ${t(units[i])}`;
  }

  function formatDate(iso: string): string {
    return new Date(iso).toLocaleDateString(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  return { formatBytes, formatDate, locale };
}
