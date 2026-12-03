'use client';

import { useState, FormEvent, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiPost } from '@/lib/api';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';
import Spinner from '@/components/ui/Spinner';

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
      <div className="text-center">
        <h1 className="text-xl font-semibold text-text-light mb-2">{t('invalidTitle')}</h1>
        <p className="text-sm text-text-helper mb-6">
          {t('invalidBody')}
        </p>
        <Link href="/forgot-password" className="text-sm text-link-blue hover:underline">
          {t('requestNew')}
        </Link>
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
      <div className="text-center">
        <div className="w-12 h-12 rounded-full bg-[#22c55e]/10 border border-[#22c55e]/20 flex items-center justify-center mx-auto mb-4">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path d="M5 13l4 4L19 7" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </div>
        <h1 className="text-xl font-semibold text-text-light mb-2">{t('successTitle')}</h1>
        <p className="text-sm text-text-helper">
          {t('redirecting')}
        </p>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-xl font-semibold text-text-light text-center mb-1">
        {t('title')}
      </h1>
      <p className="text-sm text-text-helper text-center mb-8">
        {t('subtitle')}
      </p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Input
          label={t('newPassword')}
          type="password"
          placeholder={t('newPasswordPlaceholder')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <Input
          label={t('confirm')}
          type="password"
          placeholder={t('confirmPlaceholder')}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />

        {error && <p className="text-sm text-[#f05252]">{error}</p>}

        <Button
          type="submit"
          loading={loading}
          className="w-full justify-center bg-action-blue text-white border-[rgba(16,96,255,0.5)] hover:bg-[#0a50e0]"
        >
          {t('submit')}
        </Button>
      </form>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] px-6">
      <div className="w-full max-w-sm">
        <Suspense fallback={
          <div className="flex justify-center py-12">
            <Spinner size={20} color="#656a76" />
          </div>
        }>
          <ResetPasswordForm />
        </Suspense>
      </div>
    </div>
  );
}
