import type { ComponentPropsWithoutRef } from 'react';

type NativeButton = ComponentPropsWithoutRef<'button'>;
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const cx = (...classes: Array<string | false | undefined>) => classes.filter(Boolean).join(' ');

export const buttonClass = (variant: Variant = 'primary', size: 'sm' | 'md' = 'md', extra?: string) =>
  cx('lt-btn', variant !== 'primary' && `lt-btn--${variant}`, size === 'sm' && 'lt-btn--sm', extra);

export function Button({ variant, size, busy, className, disabled, ...props }:
  NativeButton & { variant?: Variant; size?: 'sm' | 'md'; busy?: boolean }) {
  return <button type="button" {...props} aria-busy={busy} disabled={disabled || busy} className={buttonClass(variant,size,className)} />;
}
export function Chip({ pressed, className, ...props }: NativeButton & { pressed: boolean }) {
  return <button type="button" {...props} aria-pressed={pressed} className={cx('lt-chip',className)} />;
}
export function Card({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div {...props} className={cx('lt-card',className)} />;
}
export function Badge({ tone, className, ...props }: ComponentPropsWithoutRef<'span'> & {
  tone?: 'success' | 'warning' | 'error' | 'accent' | 'neutral'
}) {
  return <span {...props} data-tone={tone} className={cx('lt-badge',className)} />;
}
export function Input({ className, ...props }: ComponentPropsWithoutRef<'input'>) {
  return <input {...props} className={cx('lt-field',className)} />;
}
export function Poster({ src, duration, children, className, ...props }: NativeButton & {
  src?: string | null; duration?: string
}) {
  return <button type="button" {...props} className={cx('lt-poster',className)}>
    {src && <img src={src} alt="" loading="lazy" />}
    {duration && <span className="lt-poster-time">{duration}</span>}
    <span className="lt-poster-title">{children}</span>
  </button>;
}
