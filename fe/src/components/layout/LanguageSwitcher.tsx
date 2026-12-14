'use client';

import { useLocale, useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { locales, LOCALE_COOKIE, type Locale } from '@/i18n/config';
import { publishingDocsPath } from '@/lib/site';
import { cn } from '@/lib/utils';

export default function LanguageSwitcher() {
  const locale = useLocale();
  const pathname = usePathname();
  const basePath = pathname.replace(/\/ru$/, '');
  const isGuide = basePath === publishingDocsPath || basePath.startsWith('/guides/');
  const current = isGuide ? pathname.endsWith('/ru') ? 'ru' : 'en' : locale;
  const t = useTranslations('language');
  const router = useRouter();

  function choose(next: Locale) {
    if (next === current) return;
    document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    if (isGuide) router.push(next === 'ru' ? basePath + '/ru' : basePath);
    else router.refresh();
  }

  return (
    <div role="group" aria-label={t('label')} className="flex items-center border border-rule rounded-pill p-0.5">
      {locales.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => choose(l)}
          aria-pressed={l === current}
          title={t(l)}
          lang={l}
          className={cn(
            'rounded-pill uppercase h-8 px-2.5 text-xs transition-colors duration-micro ease-out',
            l === current ? 'bg-paper-3 text-ink' : 'text-muted hover:text-ink hover:bg-paper-3',
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
