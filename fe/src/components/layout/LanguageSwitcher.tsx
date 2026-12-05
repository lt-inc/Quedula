'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { locales, LOCALE_COOKIE, type Locale } from '@/i18n/config';
import { cn } from '@/lib/utils';

export default function LanguageSwitcher() {
  const current = useLocale();
  const t = useTranslations('language');
  const router = useRouter();

  function choose(next: Locale) {
    if (next === current) return;
    document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }

  return (
    <div role="group" aria-label={t('label')} className="flex items-center border border-rule-2">
      {locales.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => choose(l)}
          aria-pressed={l === current}
          title={t(l)}
          lang={l}
          className={cn(
            'h-8 px-2.5 text-xs transition-colors duration-micro ease-out',
            l === current ? 'bg-ink text-paper' : 'text-muted hover:text-ink hover:bg-paper-3',
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
