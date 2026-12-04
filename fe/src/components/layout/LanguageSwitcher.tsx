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
    <div role="group" aria-label={t('label')} className="flex items-center rounded-standard border border-border-subtle p-0.5">
      {locales.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => choose(l)}
          aria-pressed={l === current}
          title={t(l)}
          className={cn(
            'px-2 py-0.5 text-xs rounded-standard uppercase transition-colors duration-150',
            l === current
              ? 'bg-[rgba(178,182,189,0.15)] text-text-light'
              : 'text-text-helper hover:text-text-secondary',
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
