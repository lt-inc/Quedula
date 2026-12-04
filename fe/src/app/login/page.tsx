'use client';

import { useState, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/lib/auth';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';

export default function LoginPage() {
  const t = useTranslations('auth.login');
  const { login } = useAuth();
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      router.replace('/dashboard');
    } catch (err) {
      setError((err as Error).message || t('failed'));
    } finally {
      setLoading(false);
    }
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

          <div className="flex justify-end -mt-1">
            <Link href="/forgot-password" className="text-xs text-link-blue hover:underline">
              {t('forgot')}
            </Link>
          </div>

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
          {t('noAccount')}{' '}
          <Link href="/register" className="text-link-blue hover:underline">
            {t('signUp')}
          </Link>
        </p>
      </div>
    </div>
  );
}
