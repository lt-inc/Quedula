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
  pending: 'text-ink-2 bg-paper-3',
  publishing: 'text-accent bg-paper-3',
  published: 'text-success bg-paper-3',
  failed: 'text-error bg-paper-3',
  paused: 'text-warning bg-paper-3',
  cancelled: 'text-muted bg-paper-3',
  unconfirmed: 'text-warning bg-paper-3',
};

export default function Badge({ status, label, platform = 'tiktok', className }: BadgeProps) {
  const t = useTranslations('status');
  const key: Status = status in tone ? status : 'pending';
  const text = key === 'unconfirmed' ? t(platform === 'youtube' ? 'unconfirmedYoutube' : 'unconfirmed') : t(key);
  return (
    <span className={cn('inline-flex items-center text-xs font-medium px-2 py-0.5 whitespace-nowrap', tone[key], className)}>
      {label ?? text}
    </span>
  );
}
