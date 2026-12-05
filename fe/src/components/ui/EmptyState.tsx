import React from 'react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  /** What belongs here, in a few words. */
  title: string;
  /** One sentence on how it fills. */
  body?: string;
  /** The one action that fills it (a Button). */
  action?: React.ReactNode;
  className?: string;
  compact?: boolean;
}

/** The empty state of a region that loads data: what belongs here and the one action that fills it. */
export default function EmptyState({ title, body, action, className, compact = false }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-start gap-3', compact ? 'py-6' : 'py-12', className)}>
      <p className={cn('text-ink', compact ? 'text-base' : 'text-lg')}>{title}</p>
      {body && <p className="text-sm text-muted max-w-prose">{body}</p>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
