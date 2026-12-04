'use client';

import { useEffect, useState, FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';

export default function RegisterPage() {
  const t = useTranslations('auth.register');
  const { register } = useAuth();
  useEffect(() => {
    apiGet<{ ltid: boolean }>('/auth/methods').then(({ ltid }) => {
      if (ltid) window.location.replace('/login');
    }).catch(() => {});
  }, []);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [registered, setRegistered] = useState(false);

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
      await register(email, password, name);
      setRegistered(true);
    } catch (err) {
      setError((err as Error).message || t('failed'));
    } finally {
      setLoading(false);
    }
  }

  if (registered) {
    return (
      <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] px-6">
        <div className="w-full max-w-sm text-center">
          <div className="w-12 h-12 rounded-full bg-action-blue/10 border border-action-blue/20 flex items-center justify-center mx-auto mb-4">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" stroke="#1060ff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <h1 className="text-xl font-semibold text-text-light mb-2">{t('checkEmailTitle')}</h1>
          <p className="text-sm text-text-helper mb-6 leading-relaxed">
            {t.rich('checkEmailBody', {
              email: () => <span className="text-text-secondary">{email}</span>,
            })}
            <br />
            {t('checkEmailAction')}
          </p>
          <Link
            href="/dashboard"
            className="text-sm text-link-blue hover:underline"
          >
            {t('continue')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] px-6">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold text-text-light text-center mb-1">
          {t('title')}
        </h1>
        <p className="text-sm text-text-helper text-center mb-8">
          {t('subtitle')}
        </p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            label={t('name')}
            type="text"
            placeholder={t('namePlaceholder')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            label={t('email')}
            type="email"
            placeholder={t('emailPlaceholder')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Input
            label={t('password')}
            type="password"
            placeholder={t('passwordPlaceholder')}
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

          {error && (
            <p className="text-sm text-[#f05252]">{error}</p>
          )}

          <Button
            type="submit"
            loading={loading}
            className="w-full justify-center bg-action-blue text-white border-[rgba(16,96,255,0.5)] hover:bg-[#0a50e0]"
          >
            {t('submit')}
          </Button>
        </form>

        <p className="text-sm text-text-helper text-center mt-6">
          {t('haveAccount')}{' '}
          <Link href="/login" className="text-link-blue hover:underline">
            {t('signIn')}
          </Link>
        </p>
      </div>
    </div>
  );
}
