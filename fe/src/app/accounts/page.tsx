'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Account } from '@/lib/api';
import { apiGet } from '@/lib/api';
import AccountCard from '@/components/accounts/AccountCard';
import ConnectButton from '@/components/accounts/ConnectButton';
import Spinner from '@/components/ui/Spinner';
import AuthGuard from '@/components/auth/AuthGuard';

export default function AccountsPage() {
  const t = useTranslations('accounts');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiGet<Account[]>('/accounts')
      .then(setAccounts)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <AuthGuard>
    <div className="max-w-4xl mx-auto px-6 py-10">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-8">
        <div>
          <h1 className="text-xl font-semibold text-text-light">{t('title')}</h1>
          <p className="text-sm text-text-helper mt-0.5">
            {t('subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <ConnectButton platform="tiktok" />
          <ConnectButton platform="youtube" />
        </div>
      </div>

      {/* Body */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Spinner size={24} color="#656a76" />
        </div>
      ) : error ? (
        <div className="rounded-card border border-[rgba(240,82,82,0.2)] bg-[rgba(240,82,82,0.06)] px-5 py-4">
          <p className="text-sm text-[#f87171]">{error}</p>
        </div>
      ) : accounts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-14 h-14 rounded-card border border-border-subtle bg-surface-dark flex items-center justify-center mb-5">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
              <circle cx="14" cy="14" r="11" stroke="#656a76" strokeWidth="1.5"/>
              <path d="M14 9v5M14 17v1" stroke="#656a76" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </div>
          <p className="text-base font-medium text-text-secondary">{t('emptyTitle')}</p>
          <p className="text-sm text-text-helper mt-1 mb-6 max-w-xs">
            {t('emptyBody')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <ConnectButton platform="tiktok" />
            <ConnectButton platform="youtube" />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {accounts.map((a) => (
            <AccountCard
              key={a.id}
              account={a}
              onDisconnected={(id) => setAccounts((prev) => prev.filter((x) => x.id !== id))}
              onRefreshed={(updated) =>
                setAccounts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
              }
            />
          ))}
        </div>
      )}
    </div>
    </AuthGuard>
  );
}
