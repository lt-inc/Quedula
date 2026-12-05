import React from 'react';
import { cn } from '@/lib/utils';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'sm' | 'md' | 'lg' | 'none';
  /** raised: one lightness step up with the ground's shadow (menus, dialogs, the item in focus). */
  raised?: boolean;
  as?: 'div' | 'section' | 'article';
}

/**
 * A surface is a step of lightness, cut square. No outline around it.
 * Never put a Card inside a Card: inside a surface, part rows with a hairline (border-rule).
 */
export default function Card({ children, className, padding = 'md', raised = false, as: Tag = 'div' }: CardProps) {
  const paddings = {
    none: '',
    sm: 'p-4',
    md: 'p-5',
    lg: 'p-6',
  };

  return (
    <Tag className={cn(raised ? 'bg-paper-3 shadow-card' : 'bg-paper-2', 'rounded-card', paddings[padding], className)}>
      {children}
    </Tag>
  );
}

interface CardHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function CardHeader({ title, description, action }: CardHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-4 mb-5">
      <div className="min-w-0">
        <h2 className="text-lg text-ink">{title}</h2>
        {description && <p className="text-sm text-muted mt-1">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CardDivider() {
  return <div className="border-t border-rule my-4" />;
}
