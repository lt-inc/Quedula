'use client';

import { useEffect, useState, FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';

const quietLink =
  'text-muted underline underline-offset-4 decoration-rule-2 hover:text-ink hover:decoration-accent active:text-ink-2 transition-colors duration-micro ease-out';
const column = 'flex items-center justify-center min-h-[calc(100dvh-var(--shell-bar))] px-6 py-16';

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
      <div className={column}>
        <div className="w-full max-w-sm" role="status">
          <h1 className="text-display">{t('checkEmailTitle')}</h1>
          <p className="mt-4 text-sm text-ink-2">
            {t.rich('checkEmailBody', {
              email: () => <span className="text-ink font-medium">{email}</span>,
            })}
          </p>
          <p className="mt-2 text-sm text-muted">{t('checkEmailAction')}</p>
          <p className="mt-8 text-sm">
            <Link href="/dashboard" className={quietLink}>
              {t('continue')}
            </Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={column}>
      <div className="w-full max-w-sm">
        <h1 className="text-display">{t('title')}</h1>
        <p className="mt-3 text-sm text-muted">{t('subtitle')}</p>

        <form onSubmit={handleSubmit} className="mt-8 bg-paper-2 p-6 flex flex-col gap-4">
          <Input
            label={t('name')}
            type="text"
            name="name"
            autoComplete="name"
            placeholder={t('namePlaceholder')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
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
          <Input
            label={t('password')}
            type="password"
            name="password"
            autoComplete="new-password"
            placeholder={t('passwordPlaceholder')}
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

          {error && (
            <p role="alert" className="text-sm text-error">{error}</p>
          )}

          <Button type="submit" loading={loading} className="w-full">
            {t('submit')}
          </Button>
        </form>

        <p className="text-sm text-muted mt-6">
          {t('haveAccount')}{' '}
          <Link href="/login" className={quietLink}>
            {t('signIn')}
          </Link>
        </p>
      </div>
    </div>
  );
}
