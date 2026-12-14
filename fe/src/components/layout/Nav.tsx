'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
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
    <Link href="/" className="flex items-center gap-2 shrink-0 -mx-1 px-1 py-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="" width={22} height={22} className="shrink-0 logo-on-light" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-light.png" alt="" width={22} height={22} className="shrink-0 logo-on-dark" />
      <span className="display text-base text-ink">Quedula</span>
    </Link>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  return (
    <ul className="flex flex-col gap-px">
      {navLinks.map((link) => {
        const active = pathname === link.href || pathname.startsWith(link.href + '/');
        return (
          <li key={link.href}>
            <Link
              href={link.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center h-10 px-3 text-sm transition-colors duration-micro ease-out',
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

/** Signed in: a sidebar at 60rem and up, a bar with a menu below it. Signed out: a top bar. */
export default function Nav() {
  const t = useTranslations('nav');
  const { user, loading } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => setMenuOpen(false), [pathname]);

  if (!loading && user) {
    return (
      <>
        <aside className="hidden min-[960px]:flex fixed inset-y-0 left-0 z-sticky-nav w-sidebar flex-col gap-8 bg-paper-2 px-4 py-5">
          <Wordmark />
          <nav aria-label={t('mainNav')} className="flex-1 overflow-y-auto -mx-1 px-1">
            <NavList />
          </nav>
          <AccountFoot />
        </aside>

        <header className="min-[960px]:hidden sticky top-0 z-sticky-nav bg-paper-2">
          <div className="h-shell-bar px-4 flex items-center justify-between gap-4">
            <Wordmark />
            <button
              type="button"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              onClick={() => setMenuOpen((o) => !o)}
              className={buttonClasses('secondary', 'sm')}
            >
              {t('menu')}
            </button>
          </div>
          {menuOpen && (
            <div id="mobile-nav" className="border-t border-rule px-4 py-4 flex flex-col gap-6 max-h-[calc(100dvh-var(--shell-bar))] overflow-y-auto">
              <nav aria-label={t('mainNav')}>
                <NavList onNavigate={() => setMenuOpen(false)} />
              </nav>
              <AccountFoot />
            </div>
          )}
        </header>
      </>
    );
  }

  return (
    <header className="sticky top-0 z-sticky-nav bar-translucent">
      <div className="max-w-container mx-auto px-4 sm:px-6 h-shell-bar flex items-center justify-between gap-4">
        <Wordmark />
        <div className="flex items-center gap-2">
          <ThemeSwitcher className="hidden sm:flex" />
          <LanguageSwitcher />
          {!loading && (
            <>
              <Link href="/login" className={buttonClasses('ghost', 'sm')}>
                {t('login')}
              </Link>
              <Link href="/register" className={buttonClasses('primary', 'sm')}>
                {t('signUp')}
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
