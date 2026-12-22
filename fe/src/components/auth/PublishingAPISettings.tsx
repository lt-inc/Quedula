'use client';

import { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { apiDelete, apiGet, apiPatch, apiPost, type Account } from '@/lib/api';
import { publishingDocsUrl } from '@/lib/site';
import Button from '@/components/ui/Button';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import Skeleton from '@/components/ui/Skeleton';
import { fieldClasses, labelClasses } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';

type PublishingKey = { id: string; prefix: string; name: string };
type Settings = {
  keys: PublishingKey[];
  account_ids: string[];
  library_bytes: number;
  free_library_limit: number;
  spent: number;
  reserved: number;
  tariff: { unlimited?: boolean; telegram_bonus: number; free: boolean; paid_plan: boolean; starts_at: string | null; ends_at: string | null; publication_limit: number; account_limit: number };
};

export default function PublishingAPISettings() {
  const t = useTranslations('settings.publishingApi');
  const tu = useTranslations('ui');
  const locale = useLocale();
  const { toast } = useToast();
  const nameId = useId();
  const newKeyId = useId();
  const [data, setData] = useState<Settings | null>(null);
  const ta = useTranslations('settings.automation');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [newKey, setNewKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<PublishingKey | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let mounted = true;
    async function load() {
      const [settings, channels] = await Promise.all([
        apiGet<Settings>('/auth/publishing'),
        apiGet<Account[]>('/accounts'),
      ]);
      if (!mounted) return;
      setData(settings);
      setAccounts(channels);
      setSelected(settings.account_ids);
    }
    setError('');
    void load().catch((err) => { if (mounted) setError((err as Error).message); });
    return () => { mounted = false; };
  }, [attempt]);


  const end = data?.tariff.ends_at;
  const start = data?.tariff.starts_at;
  const active = Boolean(start && end && Date.parse(start) <= Date.now() && Date.parse(end) > Date.now());

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(newKey);
      toast(t('copied'));
    } catch {
      toast(t('copyFailed'), 'error');
    }
  }

  return (
    <section aria-labelledby="settings-publishing" className="grid gap-6 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] p-4 sm:p-7 lt-card mb-6">
      <div className="min-w-0">
        <h2 id="settings-publishing" className="text-lg text-ink">{t('title')}</h2>
        <Link href={publishingDocsUrl(locale)} className="mt-2 inline-block text-sm text-ink-2 underline hover:text-ink">
          {t('guide')}
        </Link>
        {data && active && (
          <div className="mt-6 space-y-3 text-sm text-muted">
            {(data.tariff.free || data.tariff.paid_plan) && <p className="text-ink">{t(data.tariff.free ? 'free' : 'paid')}</p>}
            <p className="num">
              {data.tariff.unlimited ? t('unlimited') : t('limits', { posts: data.tariff.publication_limit, accounts: data.tariff.account_limit })}
            </p>
            {!data.tariff.unlimited && <progress className="w-full accent-accent" max={data.tariff.publication_limit}
              value={data.spent + data.reserved} aria-label={t('used', { spent: data.spent, reserved: data.reserved })} />}
            <p>{t('used', { spent: data.spent, reserved: data.reserved })}</p>
            {data.tariff.free && (
              <>
                <p>{t('platforms')}</p>
                <Link href="/library" className="block underline underline-offset-4">
                  {t('space', {
                    used: Math.ceil(data.library_bytes / 1048576),
                    limit: data.free_library_limit / 1048576,
                  })}
                </Link>
              </>
            )}
          </div>
        )}
      </div>

      <div className="min-w-0 max-w-xl flex flex-col gap-6">
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className="text-sm text-error">{error}</p>
            {!data && (
              <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                {tu('retry')}
              </Button>
            )}
          </div>
        )}
        {notice && <p role="status" className="text-sm text-success">{notice}</p>}

        {!data && !error && (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        )}

        {data && !active && <p className="text-sm text-muted">{t('inactive')}</p>}

        {data && active && (
          <>
            <div className="space-y-3 bg-paper-2 p-5 text-sm">
              <h3 className="font-medium">{ta('bonus', { n: data.tariff.telegram_bonus ?? 0 })}</h3>
              <p className="text-muted">{ta('telegram')}</p>
              <div className="flex flex-wrap gap-3 items-center">
                <a className="underline" href="https://auth.legendary-trio.me/dashboard" target="_blank" rel="noopener noreferrer">{ta('open')}</a>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void perform(async () => {
                  const result = await apiPost<{ linked: boolean; bonus: number }>('/auth/publishing/telegram', {});
                  setNotice(result.linked ? ta('bonus', { n: result.bonus }) : ta('link'));
                  const fresh = await apiGet<Settings>('/auth/publishing');
                  setData(fresh);
                })}>{ta('check')}</Button>
              </div>
              {selected.length > data.tariff.account_limit && <p className="text-error">{ta('excess')}</p>}
            </div>
            <fieldset>
              <legend className={labelClasses}>{t('channels')}</legend>
              {accounts.length === 0 ? (
                <Link href="/accounts" className="block text-sm mt-3 underline">{t('noChannels')}</Link>
              ) : (
                <div className="mt-2 divide-y divide-rule border-y border-rule">
                  {accounts.map((account) => {
                    const checked = selected.includes(account.id);
                    return (
                      <label key={account.id} className="flex items-center gap-3 py-3 text-sm text-ink cursor-pointer">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-accent"
                          checked={checked}
                          disabled={busy || (!checked && selected.length >= data.tariff.account_limit)}
                          onChange={() => setSelected((old) => checked ? old.filter((id) => id !== account.id) : [...old, account.id])}
                        />
                        <span className="flex-1 min-w-0 truncate">{account.tiktok_nickname || account.tiktok_username}</span>
                        <span className="text-xs text-muted shrink-0">{account.platform === 'youtube' ? 'YouTube' : 'TikTok'}</span>
                      </label>
                    );
                  })}
                </div>
              )}
              <div className="mt-4">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy || selected.length > data.tariff.account_limit}
                  onClick={() => void perform(async () => {
                    await apiPatch('/auth/publishing/accounts', { account_ids: selected });
                    setNotice(t('saved'));
                  })}
                >
                  {t('save')}
                </Button>
              </div>
            </fieldset>

            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void perform(async () => {
                  const created = await apiPost<{ key: string; item: PublishingKey }>('/auth/publishing/keys', { name });
                  setData((old) => old && ({ ...old, keys: [created.item, ...old.keys] }));
                  setNewKey(created.key);
                  setName('');
                });
              }}
            >
              <div className="flex flex-col gap-1.5 flex-1 min-w-[12rem]">
                <label htmlFor={nameId} className={labelClasses}>{t('name')}</label>
                <input
                  id={nameId}
                  required
                  maxLength={40}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={fieldClasses}
                />
              </div>
              <Button type="submit" variant="secondary" loading={busy}>{t('create')}</Button>
            </form>
          </>
        )}

        {newKey && (
          <div role="status" className="flex flex-col gap-1.5">
            <label htmlFor={newKeyId} className={labelClasses}>{t('copyOnce')}</label>
            <div className="flex gap-2">
              <input
                id={newKeyId}
                readOnly
                value={newKey}
                onFocus={(e) => e.currentTarget.select()}
                className={`${fieldClasses} font-mono`}
              />
              <Button variant="secondary" onClick={() => void copyKey()}>{t('copy')}</Button>
            </div>
          </div>
        )}

        {data && data.keys.length > 0 && (
          <div>
            <h3 className="text-sm text-ink">{t('keys')}</h3>
            <ul className="mt-2 divide-y divide-rule border-y border-rule">
              {data.keys.map((key) => (
                <li className="flex items-center gap-3 py-3 text-sm" key={key.id}>
                  <span className="flex-1 min-w-0 truncate text-ink">{key.name}</span>
                  <code className="text-xs text-muted font-mono shrink-0">{key.prefix}…</code>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => setRevoking(key)}>
                    {t('revoke')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={revoking !== null}
        tone="danger"
        title={t('revokeTitle', { name: revoking?.name ?? '' })}
        body={t('revokeBody')}
        confirmLabel={t('revoke')}
        loading={busy}
        onCancel={() => setRevoking(null)}
        onConfirm={() => {
          const key = revoking;
          if (!key) return;
          void perform(async () => {
            await apiDelete(`/auth/publishing/keys/${key.id}`);
            setData((old) => old && ({ ...old, keys: old.keys.filter((other) => other.id !== key.id) }));
            setNewKey('');
          }).then(() => setRevoking(null));
        }}
      />
    </section>
  );
}
