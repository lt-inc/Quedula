import { cn } from '@/lib/utils';

type Status = 'pending' | 'publishing' | 'published' | 'failed' | 'unconfirmed';

interface BadgeProps {
  status: Status;
  label?: string;
}

const config: Record<Status, { label: string; dot: string; text: string; bg: string }> = {
  pending: {
    label: 'Pending',
    dot: 'bg-[#656a76]',
    text: 'text-[#9a9fad]',
    bg: 'bg-[rgba(101,106,118,0.12)]',
  },
  publishing: {
    label: 'Publishing',
    dot: 'bg-action-blue animate-pulse',
    text: 'text-[#5b8fff]',
    bg: 'bg-[rgba(16,96,255,0.1)]',
  },
  published: {
    label: 'Published',
    dot: 'bg-[#22c55e]',
    text: 'text-[#4ade80]',
    bg: 'bg-[rgba(34,197,94,0.1)]',
  },
  failed: {
    label: 'Failed',
    dot: 'bg-[#f05252]',
    text: 'text-[#f87171]',
    bg: 'bg-[rgba(240,82,82,0.1)]',
  },
  unconfirmed: {
    label: 'Check TikTok',
    dot: 'bg-[#f59e0b]',
    text: 'text-[#fbbf24]',
    bg: 'bg-[rgba(245,158,11,0.1)]',
  },
};

export default function Badge({ status, label }: BadgeProps) {
  const c = config[status] ?? config.pending;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium px-2 py-0.5 rounded-subtle',
        c.bg,
        c.text,
      )}
    >
      <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', c.dot)} />
      {label ?? c.label}
    </span>
  );
}
