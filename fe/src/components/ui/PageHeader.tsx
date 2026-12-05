import React from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  /** At most one primary Button; the rest secondary or ghost. */
  actions?: React.ReactNode;
}

/** The head of an app screen: an expanded light title, one line under it, the actions on the right. */
export default function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
      <div className="min-w-0">
        <h1 className="text-display text-ink">{title}</h1>
        {description && <p className="text-sm text-muted mt-2 max-w-prose">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
