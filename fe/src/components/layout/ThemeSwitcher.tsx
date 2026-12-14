'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { applyTheme, defaultTheme, isTheme, themes, type Theme } from '@/lib/theme';
import { cn } from '@/lib/utils';

/** A compact select of the colour themes; the choice applies at once and is kept in a cookie. */
export default function ThemeSwitcher({ className }: { className?: string }) {
  const t = useTranslations('theme');
  const [theme, setTheme] = useState<Theme>(defaultTheme);

  useEffect(() => {
    const current = document.documentElement.dataset.theme;
    if (isTheme(current)) setTheme(current);
  }, []);

  return (
    <label className={cn('flex items-center gap-2 text-xs text-muted', className)}>
      <span className="shrink-0">{t('label')}</span>
      <select
        value={theme}
        onChange={(e) => {
          const next = e.target.value;
          if (!isTheme(next)) return;
          setTheme(next);
          applyTheme(next);
        }}
        className="rounded-pill h-9 min-w-0 flex-1 bg-paper text-ink text-xs border border-rule px-2 hover:border-muted focus-visible:border-accent transition-colors duration-micro ease-out"
      >
        {themes.map((th) => (
          <option key={th} value={th}>
            {t(th)}
          </option>
        ))}
      </select>
    </label>
  );
}
