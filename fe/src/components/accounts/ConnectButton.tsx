'use client';

import { useTranslations } from 'next-intl';
import type { Platform } from '@/lib/api';
import { buttonClasses, type ButtonSize, type ButtonVariant } from '@/components/ui/Button';

const HREF: Record<Platform, string> = {
  tiktok: '/api/auth/tiktok',
  youtube: '/api/auth/youtube',
};

interface ConnectButtonProps {
  platform?: Platform;
  /** Secondary by default: the screen's one primary action is usually elsewhere. */
  variant?: ButtonVariant;
  size?: ButtonSize;
}

// A plain <a>: the OAuth start is a server redirect, not a client route.
export default function ConnectButton({ platform = 'tiktok', variant = 'secondary', size = 'md' }: ConnectButtonProps) {
  const t = useTranslations('connect');
  return (
    <a href={HREF[platform]} className={buttonClasses(variant, size)}>
      {t(platform)}
    </a>
  );
}
