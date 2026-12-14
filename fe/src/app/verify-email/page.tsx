'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import Spinner from '@/components/ui/Spinner';

const quietLink =
  'text-muted underline underline-offset-4 decoration-rule-2 hover:text-ink hover:decoration-accent active:text-ink-2 transition-colors duration-micro ease-out';

function VerifyEmailContent() {
  const t = useTranslations('auth.verify');
  const searchParams = useSearchParams();
  const error = searchParams.get('error');

  // If there's a token param, the backend /auth/verify-email handles it
  // and redirects to /dashboard?verified=true on success.
  // This page is only shown on error or when user lands here directly.

  if (error) {
    return (
      <div>
        <h1 className="text-display">{t('failedTitle')}</h1>
        <p role="alert" className="mt-4 text-sm text-error">{t('failedBody')}</p>
        <p className="mt-8 text-sm">
          <Link href="/dashboard" className={quietLink}>
            {t('goDashboard')}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-display">{t('title')}</h1>
      <p className="mt-4 text-sm text-ink-2">{t('body')}</p>
      <p className="mt-8 text-sm">
        <Link href="/dashboard" className={quietLink}>
          {t('goDashboard')}
        </Link>
      </p>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex items-center justify-center min-h-[calc(100dvh-var(--shell-bar))] px-6 py-16">
      <div className="w-full max-w-md">
        <Suspense fallback={
          <div className="flex justify-center py-12">
            <Spinner size={20} className="text-muted" />
          </div>
        }>
          <VerifyEmailContent />
        </Suspense>
      </div>
    </div>
  );
}
