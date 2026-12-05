'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Account } from '@/lib/api';
import { apiDelete, apiPost } from '@/lib/api';
import { useFormatters } from '@/lib/useFormatters';
import Button from '@/components/ui/Button';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

interface AccountCardProps {
  account: Account;
  onDisconnected: (id: string) => void;
  onRefreshed: (account: Account) => void;
}

/**
 * One connected account as a row: avatar, name, platform, whether it can post, actions.
 * Rendered inside a surface; the parent parts rows with hairlines (divide-y divide-rule).
 */
export default function AccountCard({ account, onDisconnected, onRefreshed }: AccountCardProps) {
  const t = useTranslations('accountCard');
  const { formatDate } = useFormatters();
  const { toast } = useToast();
  const isYoutube = account.platform === 'youtube';
  const displayName = isYoutube ? account.channel_title || account.tiktok_username : `@${account.tiktok_username}`;
  const [confirming, setConfirming] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      await apiDelete(`/accounts/${account.id}`);
      setConfirming(false);
      onDisconnected(account.id);
    } catch (e) {
      toast((e as Error).message, 'error');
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
      toast((e as Error).message, 'error');
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
      {/* Avatar: the initial sits under the image and shows if it fails to load. */}
      <div className="relative w-10 h-10 rounded-full overflow-hidden bg-paper-3 shrink-0">
        <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-ink-2 text-base font-medium">
          {displayName.replace(/^@/, '')[0]?.toUpperCase()}
        </div>
        {account.avatar_url && (
          <img
            src={account.avatar_url}
            alt=""
            width={40}
            height={40}
            className="absolute inset-0 w-full h-full object-cover"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
        )}
      </div>

      <div className="flex-1 min-w-[12rem]">
        <div className="flex items-baseline gap-3 min-w-0">
          {isYoutube && account.channel_url ? (
            <a
              href={account.channel_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-medium text-ink truncate hover:text-accent transition-colors duration-micro"
            >
              {displayName}
            </a>
          ) : (
            <span className="text-sm font-medium text-ink truncate">{displayName}</span>
          )}
          <span className="text-xs text-muted shrink-0">{isYoutube ? 'YouTube' : 'TikTok'}</span>
        </div>
        {!isYoutube && account.tiktok_nickname && (
          <p className="text-xs text-ink-2 truncate mt-1">{account.tiktok_nickname}</p>
        )}
        <p className="text-xs text-muted mt-1">
          {account.can_post ? (
            <span className="text-success">{t('canPost')}</span>
          ) : (
            <span className="text-warning">
              {t('cannotPost')}
              {account.can_post_reason && <span className="text-muted"> ({account.can_post_reason})</span>}
            </span>
          )}
          <span className="sr-only">. </span>
          <span className="ml-3 whitespace-nowrap">{t('connectedOn', { date: formatDate(account.created_at) })}</span>
        </p>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <Button variant="ghost" size="sm" loading={refreshing} onClick={handleRefresh}>
          {t('refresh')}
        </Button>
        <Button variant="danger" size="sm" onClick={() => setConfirming(true)}>
          {t('disconnect')}
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        tone="danger"
        title={t('disconnect')}
        body={t(isYoutube ? 'disconnectConfirmYoutube' : 'disconnectConfirmTiktok', { name: displayName })}
        confirmLabel={t('disconnect')}
        loading={disconnecting}
        onConfirm={() => void handleDisconnect()}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
