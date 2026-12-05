'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Account } from '@/lib/api';
import { apiGet } from '@/lib/api';
import AccountCard from '@/components/accounts/AccountCard';
import ConnectButton from '@/components/accounts/ConnectButton';
import AuthGuard from '@/components/auth/AuthGuard';
import PageHeader from '@/components/ui/PageHeader';
import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import { SkeletonRows } from '@/components/ui/Skeleton';

function ConnectButtons() {
  return (
    <>
      <ConnectButton platform="tiktok" />
      <ConnectButton platform="youtube" />
    </>
  );
}

export default function AccountsPage() {
  const t = useTranslations('accounts');
  const tu = useTranslations('ui');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError('');
    apiGet<Account[]>('/accounts')
      .then(setAccounts)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [attempt]);

  const empty = !loading && !error && accounts.length === 0;

  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-6 py-10">
        {/* The empty state carries the connect actions itself; the header does not repeat them. */}
        <PageHeader title={t('title')} description={t('subtitle')} actions={empty ? undefined : <ConnectButtons />} />

        {loading ? (
          <Card padding="none" className="px-5">
            <SkeletonRows rows={3} />
          </Card>
        ) : error ? (
          <Card padding="md">
            <p role="alert" className="text-sm text-error">{error}</p>
            <div className="mt-4">
              <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                {tu('retry')}
              </Button>
            </div>
          </Card>
        ) : empty ? (
          <EmptyState
            title={t('emptyTitle')}
            body={t('emptyBody')}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <ConnectButtons />
              </div>
            }
          />
        ) : (
          <Card padding="none" className="px-5">
            <ul className="divide-y divide-rule">
              {accounts.map((a) => (
                <li key={a.id}>
                  <AccountCard
                    account={a}
                    onDisconnected={(id) => setAccounts((prev) => prev.filter((x) => x.id !== id))}
                    onRefreshed={(updated) =>
                      setAccounts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
                    }
                  />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </AuthGuard>
  );
}
