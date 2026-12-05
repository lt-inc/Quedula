'use client';

import React from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import Spinner from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

interface ButtonProps {
  /** primary: the one azure action on a screen. secondary: outlined. ghost: text only. danger: destructive. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  children: React.ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
  /** Renders a Next.js link styled as a button (never wrap a Button in a Link). */
  href?: string;
  title?: string;
  'aria-label'?: string;
}

export function buttonClasses(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', className?: string) {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium leading-none whitespace-nowrap select-none border ' +
    'transition-colors duration-short ease-out ' +
    'disabled:opacity-50 disabled:pointer-events-none aria-disabled:opacity-50 aria-disabled:pointer-events-none';

  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-accent text-accent-ink border-transparent hover:bg-focus active:bg-accent-2',
    secondary: 'bg-transparent text-ink border-rule-2 hover:bg-paper-2 active:bg-paper-3',
    ghost: 'bg-transparent text-ink-2 border-transparent hover:bg-paper-2 hover:text-ink active:bg-paper-3',
    danger: 'bg-transparent text-error border-rule-2 hover:bg-paper-2 hover:border-error active:bg-paper-3',
  };

  const sizes: Record<ButtonSize, string> = {
    sm: 'text-sm h-8 px-3',
    md: 'text-sm h-10 px-5',
  };

  return cn(base, variants[variant], sizes[size], className);
}

export default function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  children,
  onClick,
  type = 'button',
  disabled = false,
  className,
  href,
  title,
  'aria-label': ariaLabel,
}: ButtonProps) {
  const isDisabled = disabled || loading;
  const classes = buttonClasses(variant, size, className);
  const content = (
    <>
      {loading && <Spinner size={size === 'sm' ? 12 : 14} />}
      {children}
    </>
  );

  if (href && !isDisabled) {
    return (
      <Link href={href} className={classes} onClick={onClick} title={title} aria-label={ariaLabel}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      title={title}
      aria-label={ariaLabel}
      className={classes}
    >
      {content}
    </button>
  );
}
