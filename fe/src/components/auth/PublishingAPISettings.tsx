'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiDelete, apiGet, apiPatch, apiPost, type Account } from '@/lib/api';
import Card, { CardHeader } from '@/components/ui/Card';
import Button from '@/components/ui/Button';

type PublishingKey = { id: string; prefix: string; name: string };
type Settings = {
  keys: PublishingKey[];
  account_ids: string[];
  tariff: { starts_at: string | null; ends_at: string | null; publication_limit: number; account_limit: number };
};

export default function PublishingAPISettings() {
  const t = useTranslations('settings.publishingApi');
  const [enabled, setEnabled] = useState(false);
  const [data, setData] = useState<Settings | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [newKey, setNewKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function load() {
      const methods = await apiGet<{ ltid: boolean }>('/auth/methods');
      if (!mounted || !methods.ltid) return;
      setEnabled(true);
      const [settings, channels] = await Promise.all([
        apiGet<Settings>('/auth/publishing'),
        apiGet<Account[]>('/accounts'),
      ]);
      if (!mounted) return;
      setData(settings);
      setAccounts(channels);
      setSelected(settings.account_ids);
    }
    void load().catch((err) => { if (mounted) setError((err as Error).message); });
    return () => { mounted = false; };
  }, []);

  if (!enabled) return null;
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

  return (
    <Card padding="md" className="mb-5">
      <CardHeader title={t('title')} />
      <div className="mt-4 space-y-4">
        {error && <p role="alert" className="text-sm text-[#f87171]">{error}</p>}
        {notice && <p role="status" className="text-sm text-text-helper">{notice}</p>}
        {data && !active && <p className="text-sm text-text-helper">{t('inactive')}</p>}
        {data && active && (
          <>
            <p className="text-sm text-text-helper">{t('limits', { posts: data.tariff.publication_limit, accounts: data.tariff.account_limit })}</p>
            <fieldset className="space-y-2">
              <legend className="font-medium text-text-light mb-2">{t('channels')}</legend>
              {accounts.length === 0 && <p className="text-sm text-text-helper">{t('noChannels')}</p>}
              {accounts.map((account) => {
                const checked = selected.includes(account.id);
                return (
                  <label key={account.id} className="block text-sm text-text-secondary">
                    <input type="checkbox" className="mr-2" checked={checked} disabled={busy || (!checked && selected.length >= data.tariff.account_limit)}
                      onChange={() => setSelected((old) => checked ? old.filter((id) => id !== account.id) : [...old, account.id])} />
                    {account.platform === 'youtube' ? 'YouTube' : 'TikTok'} · {account.tiktok_nickname || account.tiktok_username}
                  </label>
                );
              })}
              <Button size="sm" disabled={busy || selected.length > data.tariff.account_limit} onClick={() => void perform(async () => {
                await apiPatch('/auth/publishing/accounts', { account_ids: selected });
                setNotice(t('saved'));
              })}>{t('save')}</Button>
            </fieldset>
            <form className="flex items-end gap-2" onSubmit={(e) => {
              e.preventDefault();
              void perform(async () => {
                const created = await apiPost<{ key: string; item: PublishingKey }>('/auth/publishing/keys', { name });
                setData((old) => old && ({ ...old, keys: [created.item, ...old.keys] }));
                setNewKey(created.key);
                setName('');
              });
            }}>
              <label className="text-sm flex-1 text-text-helper">{t('name')}
                <input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)}
                  className="mt-1 block w-full rounded-standard border border-border-subtle bg-surface-darkest px-3 py-2 text-text-light" />
              </label>
              <Button type="submit" loading={busy}>{t('create')}</Button>
            </form>
          </>
        )}
        {newKey && <div role="status" className="text-sm"><p>{t('copyOnce')}</p><code className="break-all select-all">{newKey}</code></div>}
        {data && data.keys.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-text-light">{t('keys')}</h3>
            {data.keys.map((key) => (
              <div className="flex items-center justify-between gap-2 text-sm" key={key.id}>
                <span>{key.name} · <code>{key.prefix}…</code></span>
                <Button size="sm" variant="danger" disabled={busy} onClick={() => void perform(async () => {
                  await apiDelete(`/auth/publishing/keys/${key.id}`);
                  setData((old) => old && ({ ...old, keys: old.keys.filter((other) => other.id !== key.id) }));
                  setNewKey('');
                })}>{t('revoke')}</Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
