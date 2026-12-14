'use client';

import React from 'react';
import Link from 'next/link';
import { buttonClass } from '../../../lt-ui/index';
import Spinner from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

interface ButtonProps {
  /** primary: the one accent action on a screen. secondary: outlined. ghost: text only. danger: destructive. */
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
  return buttonClass(variant, size, className);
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
