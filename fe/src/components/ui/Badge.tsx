'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

type Status = 'pending' | 'publishing' | 'published' | 'failed' | 'unconfirmed' | 'paused' | 'cancelled';

interface BadgeProps {
  status: Status;
  label?: string;
  /** Picks the platform-specific "Check ..." label for unconfirmed. */
  platform?: 'tiktok' | 'youtube';
  className?: string;
}

// The state is the word and its colour; no decorative dot.
const tone: Record<Status, string> = {
  pending: 'text-accent',
  publishing: 'text-accent',
  published: 'text-success',
  failed: 'text-error',
  paused: 'text-warning',
  cancelled: 'text-muted',
  unconfirmed: 'text-warning',
};

export default function Badge({ status, label, platform = 'tiktok', className }: BadgeProps) {
  const t = useTranslations('status');
  const key: Status = status in tone ? status : 'pending';
  const text = key === 'unconfirmed' ? t(platform === 'youtube' ? 'unconfirmedYoutube' : 'unconfirmed') : t(key);
  return (
    <span className={cn('lt-badge', tone[key], className)}>
      {label ?? text}
    </span>
  );
}
