'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';

const links = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/accounts', label: 'Accounts' },
  { href: '/upload', label: 'Upload' },
  { href: '/schedule', label: 'Schedule' },
  { href: '/settings', label: 'Settings' },
];

export default function Nav() {
  const pathname = usePathname();
  const { user, loading, logout } = useAuth();

  return (
    <header className="sticky top-0 z-50 border-b border-border-subtle bg-surface-darkest/80 backdrop-blur-md">
      <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between gap-8">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-2.5 shrink-0">
          <span className="w-6 h-6 rounded-subtle bg-action-blue flex items-center justify-center">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M2 7L6 11L12 3" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </span>
          <span className="text-sm font-semibold text-text-light tracking-tight">
            Quedula
          </span>
        </Link>

        {/* Nav links — only when authenticated */}
        {!loading && user && (
          <nav className="flex items-center gap-1">
            {links.map((link) => {
              const active = pathname === link.href || pathname.startsWith(link.href + '/');
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    'px-3 py-1.5 rounded-standard text-sm transition-colors duration-150',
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
              <span className="text-sm text-text-helper">{user.email}</span>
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
