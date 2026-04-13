'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import Spinner from './Spinner';

interface ButtonProps {
  variant?: 'primary' | 'secondary' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  children: React.ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
  href?: string;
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
}: ButtonProps) {
  const isDisabled = disabled || loading;

  const base =
    'inline-flex items-center gap-2 font-medium leading-none transition-all duration-150 cursor-pointer select-none whitespace-nowrap border';

  const variants = {
    primary:
      'bg-surface-dark text-text-secondary border-border-subtle hover:border-[rgba(178,182,189,0.65)] hover:text-text-light active:bg-[#1a1e26]',
    secondary:
      'bg-white text-[#3b3d45] border-[rgba(59,61,69,0.25)] hover:bg-[#f5f5f7] active:bg-[#ebebed]',
    danger:
      'bg-surface-dark text-[#f05252] border-[rgba(240,82,82,0.35)] hover:border-[rgba(240,82,82,0.6)] hover:bg-[rgba(240,82,82,0.06)]',
  };

  const sizes = {
    sm: 'text-xs px-3 py-2 rounded-standard',
    md: 'text-sm px-[15px] py-[9px] rounded-comfortable',
  };

  const disabledStyle = isDisabled
    ? 'opacity-50 pointer-events-none cursor-not-allowed'
    : '';

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={isDisabled}
      className={cn(base, variants[variant], sizes[size], disabledStyle, className)}
    >
      {loading && <Spinner size={size === 'sm' ? 12 : 14} />}
      {children}
    </button>
  );
}
