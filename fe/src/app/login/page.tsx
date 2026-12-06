'use client';

import { useEffect, useState, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import Input from '@/components/ui/Input';
import Button, { buttonClasses } from '@/components/ui/Button';

const quietLink =
  'text-muted underline underline-offset-4 decoration-rule-2 hover:text-ink hover:decoration-accent active:text-ink-2 transition-colors duration-micro ease-out';

export default function LoginPage() {
  const t = useTranslations('auth.login');
  const { login } = useAuth();
  const router = useRouter();

  const [mode, setMode] = useState<"loading" | "legacy" | "ltid" | "link">("loading");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('error')?.startsWith('ltid_')) setError(t('ltidError'));
    apiGet<{ ltid: boolean }>('/auth/methods')
      .then(({ ltid }) => setMode(ltid ? (params.get('ltid') === 'link' ? 'link' : 'ltid') : 'legacy'))
      .catch(() => setMode('legacy'));
  }, [t]);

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
    <div className="flex items-center justify-center min-h-[calc(100dvh-var(--shell-bar))] px-6 py-16">
      <div className="w-full max-w-sm">
        <h1 className="text-display">{t('title')}</h1>
        <p className="mt-3 text-sm text-muted">
          {t(mode === 'link' ? 'linkPrompt' : 'subtitle')}
        </p>

        {mode === 'ltid' && (
          <div className="mt-8 bg-paper-2 p-6 flex flex-col gap-4">
            <a className={buttonClasses('primary', 'md', 'w-full')} href="/api/auth/ltid">{t('ltid')}</a>
            <a className={buttonClasses('secondary', 'md', 'w-full')} href="/api/auth/ltid?prompt=select_account">{t('switchAccount')}</a>
            <a className={`text-sm text-center ${quietLink}`} href="/api/auth/ltid?link=1">{t('linkExisting')}</a>
            {error && <p role="alert" className="text-sm text-error">{error}</p>}
          </div>
        )}
        {(mode === 'legacy' || mode === 'link') && (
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
          <Input
            label={t('password')}
            type="password"
            name="password"
            autoComplete="current-password"
            placeholder={t('passwordPlaceholder')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          <div className="flex justify-end -mt-1">
            <Link href="/forgot-password" className={`text-xs ${quietLink}`}>
              {t('forgot')}
            </Link>
          </div>

          {error && (
            <p role="alert" className="text-sm text-error">{error}</p>
          )}

          <Button type="submit" loading={loading} className="w-full">
            {t(mode === 'link' ? 'linkSubmit' : 'submit')}
          </Button>
        </form>
        )}

        {mode === 'legacy' && <p className="text-sm text-muted mt-6">
          {t('noAccount')}{' '}
          <Link href="/register" className={quietLink}>
            {t('signUp')}
          </Link>
        </p>}
      </div>
    </div>
  );
}
