'use client';

import { useState, FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiPost } from '@/lib/api';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';

const quietLink =
  'text-muted underline underline-offset-4 decoration-rule-2 hover:text-ink hover:decoration-accent active:text-ink-2 transition-colors duration-micro ease-out';

export default function ForgotPasswordPage() {
  const t = useTranslations('auth.forgot');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiPost('/auth/forgot-password', { email });
      setSent(true);
    } catch (err) {
      setError((err as Error).message || t('failed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex items-center justify-center min-h-[calc(100dvh-var(--shell-bar))] px-6 py-16">
      <div className="w-full max-w-sm">
        {sent ? (
          <div role="status">
            <h1 className="text-display">{t('sentTitle')}</h1>
            <p className="mt-4 text-sm text-ink-2">
              {t.rich('sentBody', {
                email: () => <span className="text-ink font-medium">{email}</span>,
              })}
            </p>
            <p className="mt-8 text-sm">
              <Link href="/login" className={quietLink}>
                {t('back')}
              </Link>
            </p>
          </div>
        ) : (
          <>
            <h1 className="text-display">{t('title')}</h1>
            <p className="mt-3 text-sm text-muted">{t('subtitle')}</p>

            <form onSubmit={handleSubmit} className="mt-8 bg-paper-2 p-6 flex flex-col gap-4">
              <Input
                label={t('email')}
                type="email"
                name="email"
                autoComplete="email"
                placeholder={t('emailPlaceholder')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />

              {error && <p role="alert" className="text-sm text-error">{error}</p>}

              <Button type="submit" loading={loading} className="w-full">
                {t('submit')}
              </Button>
            </form>

            <p className="text-sm text-muted mt-6">
              {t('remember')}{' '}
              <Link href="/login" className={quietLink}>
                {t('signIn')}
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
