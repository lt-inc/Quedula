'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';

const links = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/accounts', label: 'Accounts' },
  { href: '/upload', label: 'Upload' },
  { href: '/library', label: 'Library' },
  { href: '/editor', label: 'Editor' },
  { href: '/studio', label: 'Studio' },
  { href: '/schedule', label: 'Schedule' },
  { href: '/calendar', label: 'Calendar' },
  { href: '/settings', label: 'Settings' },
];

export default function Nav() {
  const pathname = usePathname();
  const { user, loading, logout } = useAuth();

  return (
    <header className="sticky top-0 z-50 border-b border-border-subtle bg-surface-darkest/80 backdrop-blur-md">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4 sm:gap-8">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-2 shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-light.png" alt="Quedula" width={24} height={24} className="shrink-0" />
          <span className="text-sm font-semibold text-text-light tracking-tight">
            Quedula
          </span>
        </Link>

        {/* Nav links — only when authenticated */}
        {!loading && user && (
          <nav className="flex items-center gap-1 min-w-0 overflow-x-auto">
            {links.map((link) => {
              const active = pathname === link.href || pathname.startsWith(link.href + '/');
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    'px-3 py-1.5 rounded-standard text-sm whitespace-nowrap transition-colors duration-150',
                    active
                      ? 'text-text-light bg-[rgba(178,182,189,0.1)]'
                      : 'text-text-helper hover:text-text-secondary hover:bg-[rgba(178,182,189,0.06)]',
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        )}

        {/* Right side */}
        <div className="flex items-center gap-3 shrink-0">
          {loading ? null : user ? (
            <>
              <span className="hidden md:inline text-sm text-text-helper">{user.email}</span>
              <button
                onClick={() => logout()}
                className="text-sm px-3 py-1.5 rounded-standard text-text-helper hover:text-text-secondary hover:bg-[rgba(178,182,189,0.06)] transition-colors duration-150"
              >
                Logout
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="text-sm px-3 py-1.5 rounded-standard text-text-helper hover:text-text-secondary hover:bg-[rgba(178,182,189,0.06)] transition-colors duration-150"
              >
                Login
              </Link>
              <Link
                href="/register"
                className="text-sm px-[15px] py-[9px] rounded-comfortable bg-action-blue text-white font-medium hover:bg-[#0a50e0] transition-colors duration-150 border border-[rgba(16,96,255,0.5)]"
              >
                Sign Up
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
