'use client';

import { useState, FormEvent, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiPost } from '@/lib/api';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';
import Spinner from '@/components/ui/Spinner';

const quietLink =
  'text-muted underline underline-offset-4 decoration-rule-2 hover:text-ink hover:decoration-accent active:text-ink-2 transition-colors duration-micro ease-out';

function ResetPasswordForm() {
  const t = useTranslations('auth.reset');
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  if (!token) {
    return (
      <div>
        <h1 className="text-display">{t('invalidTitle')}</h1>
        <p role="alert" className="mt-4 text-sm text-ink-2">{t('invalidBody')}</p>
        <p className="mt-8 text-sm">
          <Link href="/forgot-password" className={quietLink}>
            {t('requestNew')}
          </Link>
        </p>
      </div>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError(t('passwordShort'));
      return;
    }
    if (password !== confirm) {
      setError(t('passwordMismatch'));
      return;
    }
    setLoading(true);
    try {
      await apiPost('/auth/reset-password', { token, new_password: password });
      setSuccess(true);
      setTimeout(() => router.replace('/login'), 2000);
    } catch (err) {
      setError((err as Error).message || t('failed'));
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <div role="status">
        <h1 className="text-display">{t('successTitle')}</h1>
        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          <Spinner size={14} />
          {t('redirecting')}
        </p>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-display">{t('title')}</h1>
      <p className="mt-3 text-sm text-muted">{t('subtitle')}</p>

      <form onSubmit={handleSubmit} className="mt-8 bg-paper-2 p-6 flex flex-col gap-4">
        <Input
          label={t('newPassword')}
          type="password"
          name="password"
          autoComplete="new-password"
          placeholder={t('newPasswordPlaceholder')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <Input
          label={t('confirm')}
          type="password"
          name="confirm"
          autoComplete="new-password"
          placeholder={t('confirmPlaceholder')}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />

        {error && <p role="alert" className="text-sm text-error">{error}</p>}

        <Button type="submit" loading={loading} className="w-full">
          {t('submit')}
        </Button>
      </form>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="flex items-center justify-center min-h-[calc(100dvh-var(--shell-bar))] px-6 py-16">
      <div className="w-full max-w-sm">
        <Suspense fallback={
          <div className="flex justify-center py-12">
            <Spinner size={20} className="text-muted" />
          </div>
        }>
          <ResetPasswordForm />
        </Suspense>
      </div>
    </div>
  );
}
