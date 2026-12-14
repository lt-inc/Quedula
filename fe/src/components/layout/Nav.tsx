'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useRef } from 'react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { useTranslations } from 'next-intl';
import LanguageSwitcher from './LanguageSwitcher';
import ThemeSwitcher from './ThemeSwitcher';
import { buttonClasses } from '@/components/ui/Button';

// The Studio tab is hidden for now; the /studio route itself is untouched.
export const navLinks = [
  { href: '/dashboard', key: 'dashboard' },
  { href: '/accounts', key: 'accounts' },
  { href: '/upload', key: 'upload' },
  { href: '/library', key: 'library' },
  { href: '/clips', key: 'clips' },
  { href: '/editor', key: 'editor' },
  { href: '/schedule', key: 'schedule' },
  { href: '/flows', key: 'flows' },
  { href: '/calendar', key: 'calendar' },
  { href: '/api-access', key: 'apiAccess' },
  { href: '/settings', key: 'settings' },
] as const;

function Wordmark() {
  return (
    <Link href="/" className="q-brand">
      <span className="q-mark" aria-hidden="true" /> Quedula
    </Link>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  return (
    <ul className="grid grid-cols-2 gap-1">
      {navLinks.map((link) => {
        const active = pathname === link.href || pathname.startsWith(link.href + '/');
        return (
          <li key={link.href}>
            <Link
              href={link.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center min-h-11 rounded-[12px] px-3 text-sm transition-colors duration-micro ease-out',
                active ? 'bg-paper-3 text-ink' : 'text-muted hover:text-ink hover:bg-paper-3',
              )}
            >
              {t(link.key)}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function AccountFoot() {
  const t = useTranslations('nav');
  const { user, logout } = useAuth();
  if (!user) return null;
  return (
    <div className="flex flex-col gap-3 border-t border-rule pt-4">
      <p className="text-xs text-muted truncate" title={user.email}>
        {t('signedInAs', { email: user.email })}
      </p>
      {user.ltid_linked && (
        <a href="/api/auth/ltid?prompt=select_account" className={buttonClasses('secondary', 'sm', 'self-start')}>
          {t('switchAccount')}
        </a>
      )}
      <ThemeSwitcher />
      <div className="flex items-center justify-between gap-2">
        <LanguageSwitcher />
        <button type="button" onClick={() => logout()} className={buttonClasses('ghost', 'sm')}>
          {t('logout')}
        </button>
      </div>
    </div>
  );
}

const primary = navLinks.filter(link => ['/dashboard', '/library', '/calendar', '/flows', '/api-access'].includes(link.href));

export default function Nav() {
  const t = useTranslations('nav');
  const { user, loading } = useAuth();
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => setOpen(false), [pathname, user]);
  useEffect(() => {
    if (!open) return;
    function close(e: Event) {
      if (!container.current?.contains(e.target as Node)) setOpen(false);
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [open]);

  return (
    <header className="sticky top-0 z-sticky-nav border-b border-rule bg-paper">
      <div className="max-w-container mx-auto px-4 sm:px-6 h-shell-bar flex items-center justify-between gap-2">
        <Wordmark />
        {user && (
          <nav aria-label={t('mainNav')} className="hidden lg:flex items-center gap-6 text-sm font-semibold">
            {primary.map(({key,href}) => (
              <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}
                className="text-muted hover:text-ink aria-[current=page]:text-accent">
                {t(key)}
              </Link>
            ))}
          </nav>
        )}
        <div className="flex items-center gap-2 sm:gap-4">
          {!user && <>
            <div className="hidden sm:flex items-center gap-4"><ThemeSwitcher /><LanguageSwitcher /></div>
            {!loading && <>
              <Link href="/login" className={buttonClasses('ghost', 'sm','q-auth-link')}>{t('login')}</Link>
              <Link href="/register" className={buttonClasses('primary', 'sm','q-register')}>{t('signUp')}</Link>
            </>}
          </>}
          <div className={cn('relative', !user && 'sm:hidden')} ref={container}>
            <button type="button" ref={trigger} aria-expanded={open} aria-controls={open ? 'q-menu' : undefined}
              onClick={() => setOpen(v => !v)} className="q-menu-trigger" aria-label={t('menu')}>
              {user && <span className="q-avatar">{(user.name || user.email).slice(0,1).toUpperCase()}</span>}
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d={open ? 'M4 4l12 12M4 16L16 4' : 'M2 5h16M2 10h16M2 15h16'} />
              </svg>
            </button>
            {open && <div id="q-menu" className="q-menu lt-card">
              {user ? <>
                <nav aria-label={t('menu')}><NavList onNavigate={() => setOpen(false)} /></nav>
                <AccountFoot />
              </> : <>
                <ThemeSwitcher /><LanguageSwitcher />
                <Link href="/register" className={buttonClasses()}>{t('signUp')}</Link>
              </>}
            </div>}
          </div>
        </div>
      </div>
    </header>
  );
}
