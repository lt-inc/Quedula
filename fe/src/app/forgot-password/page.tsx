'use client';

import { useState, FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiPost } from '@/lib/api';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';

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
    <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] px-6">
      <div className="w-full max-w-sm">
        {sent ? (
          <div className="text-center">
            <div className="w-12 h-12 rounded-full bg-[#22c55e]/10 border border-[#22c55e]/20 flex items-center justify-center mx-auto mb-4">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M5 13l4 4L19 7" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <h1 className="text-xl font-semibold text-text-light mb-2">{t('sentTitle')}</h1>
            <p className="text-sm text-text-helper mb-6 leading-relaxed">
              {t.rich('sentBody', {
                email: () => <span className="text-text-secondary">{email}</span>,
              })}
            </p>
            <Link
              href="/login"
              className="text-sm text-link-blue hover:underline"
            >
              {t('back')}
            </Link>
          </div>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-text-light text-center mb-1">
              {t('title')}
            </h1>
            <p className="text-sm text-text-helper text-center mb-8">
              {t('subtitle')}
            </p>

            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <Input
                label={t('email')}
                type="email"
                placeholder={t('emailPlaceholder')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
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

            <p className="text-sm text-text-helper text-center mt-6">
              {t('remember')}{' '}
              <Link href="/login" className="text-link-blue hover:underline">
                {t('signIn')}
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
