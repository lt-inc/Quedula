'use client';

import { useState } from 'react';
import type { Account } from '@/lib/api';
import { apiDelete, apiPost } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import Button from '@/components/ui/Button';

interface AccountCardProps {
  account: Account;
  onDisconnected: (id: string) => void;
  onRefreshed: (account: Account) => void;
}

export default function AccountCard({ account, onDisconnected, onRefreshed }: AccountCardProps) {
  const [disconnecting, setDisconnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function handleDisconnect() {
    if (!confirm(`Disconnect @${account.tiktok_username}? Pending schedules for this account will be cancelled.`)) return;
    setDisconnecting(true);
    try {
      await apiDelete(`/accounts/${account.id}`);
      onDisconnected(account.id);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const updated = await apiPost<Account>(`/accounts/${account.id}/refresh`, {});
      onRefreshed(updated);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="p-3 rounded-lg bg-[rgba(178,182,189,0.04)] border border-border-subtle space-y-3">
      {/* Top: avatar + info */}
      <div className="flex items-center gap-3">
        {/* Avatar */}
        <div className="relative w-11 h-11 rounded-full overflow-hidden bg-[rgba(178,182,189,0.1)] shrink-0 border border-border-subtle">
          <div className="absolute inset-0 flex items-center justify-center text-text-helper text-lg font-semibold">
            {account.tiktok_username[0]?.toUpperCase()}
          </div>
          {account.avatar_url && (
            <img
              src={account.avatar_url}
              alt={account.tiktok_username}
              className="absolute inset-0 w-full h-full object-cover"
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
            />
          )}
        </div>

        {/* Info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-text-light truncate">
              @{account.tiktok_username}
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e] shrink-0" title="Connected" />
          </div>
          {account.tiktok_nickname && (
            <p className="text-xs text-text-helper truncate mt-0.5">{account.tiktok_nickname}</p>
          )}
          <p className="text-xs text-[#404450] mt-0.5 whitespace-nowrap">
            Connected {formatDate(account.created_at)}
          </p>
        </div>
      </div>

      {/* Bottom: actions */}
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="primary"
          size="sm"
          loading={refreshing}
          onClick={handleRefresh}
        >
          Refresh
        </Button>
        <Button
          variant="danger"
          size="sm"
          loading={disconnecting}
          onClick={handleDisconnect}
        >
          Disconnect
        </Button>
      </div>
    </div>
  );
}
