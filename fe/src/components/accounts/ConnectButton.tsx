'use client';

import { useTranslations } from 'next-intl';
import type { Platform } from '@/lib/api';

const HREF: Record<Platform, string> = {
  tiktok: '/api/auth/tiktok',
  youtube: '/api/auth/youtube',
};

export default function ConnectButton({ platform = 'tiktok' }: { platform?: Platform }) {
  const t = useTranslations('connect');
  return (
    <a
      href={HREF[platform]}
      className="inline-flex items-center gap-2 text-sm px-[15px] py-[9px] rounded-comfortable
        bg-surface-dark text-text-secondary border border-border-subtle
        hover:border-[rgba(178,182,189,0.65)] hover:text-text-light
        transition-all duration-150 font-medium"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="shrink-0">
        <path d="M8 1v14M1 8h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
      {t(platform)}
    </a>
  );
}
