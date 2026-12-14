'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { AuthProvider } from '@/lib/auth';
import { ToastProvider } from '@/components/ui/Toast';
import { publishingDocsUrl } from '@/lib/site';
import Nav from './Nav';

function Footer() {
  const t = useTranslations('footer');
  const locale = useLocale();
  return (
    <footer className="border-t border-rule mt-16">
      <div className="max-w-container mx-auto px-4 sm:px-6 py-6 flex flex-wrap items-center justify-between gap-4">
        <p className="text-xs text-muted">{t('rights', { year: new Date().getFullYear() })}</p>
        <div className="flex flex-wrap items-center gap-4">
          <Link href={publishingDocsUrl(locale)} className="text-xs text-muted hover:text-ink hover:underline transition-colors duration-micro">
            {t('publishingApi')}
          </Link>
          <Link href="/privacy" className="text-xs text-muted hover:text-ink hover:underline transition-colors duration-micro">
            {t('privacy')}
          </Link>
          <Link href="/terms" className="text-xs text-muted hover:text-ink hover:underline transition-colors duration-micro">
            {t('terms')}
          </Link>
        </div>
      </div>
    </footer>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Nav />
      <div className="flex flex-col min-h-[calc(100dvh-var(--shell-bar))]">
        <main className="flex-1">{children}</main>
        <Footer />
      </div>
    </>
  );
}

export default function ClientLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <ToastProvider>
        <Shell>{children}</Shell>
      </ToastProvider>
    </AuthProvider>
  );
}
