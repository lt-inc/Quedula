'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { apiGet, apiPatch } from '@/lib/api';
import Button from '@/components/ui/Button';
import { fieldClasses } from '@/components/ui/Input';

type Preferences = { host: string; days: number; delivery: string };

export default function AutomationSettings() {
  const t = useTranslations('settings.automation');
  const locale = useLocale();
  const [prefs, setPrefs] = useState<Preferences>();
  const [days, setDays] = useState(0);
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load() {
    const next = await apiGet<Preferences>('/auth/automation');
    setPrefs(next);
    setDays(next.days);
  }
  useEffect(() => { void load().catch(e => setError(e.message)); }, []);

  async function save(change: { days: number } | { url: string }) {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const result = await apiPatch<{ secret: string } | undefined>('/auth/automation', change);
      if (result) {
        setSecret(result.secret);
        setUrl('');
      }
      setMessage(t('saved'));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="border-t border-rule py-8 text-sm space-y-5">
      <h2 className="text-xl">{t('title')}</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {['mcp', 'n8n', 'webhooks', 'free-posting-api'].map(topic => (
          <Link className="bg-paper-2 hover:bg-paper-3 p-5 flex items-center justify-between gap-3"
            key={topic} href={'/guides/' + topic + (locale === 'ru' ? '/ru' : '')}>
            <span>{t(topic)}</span><span aria-hidden>↗</span>
          </Link>
        ))}
      </div>
      {error && <p role="alert" className="text-error">{error}</p>}
      {message && <p role="status" className="text-success">{message}</p>}
      {prefs && <div className="grid gap-8 lg:grid-cols-2">
        <form className="space-y-3 min-w-0" onSubmit={e => { e.preventDefault(); void save({ url: url.trim() }); }}>
          <label className="block">Webhook HTTPS
            <input className={fieldClasses + ' mt-2'} type="url" pattern="https://.*" required placeholder="https://…"
              value={url} onChange={e => setUrl(e.target.value)} />
          </label>
          {prefs.host && <p className="break-all">{prefs.host} · {prefs.delivery || t('waiting')}</p>}
          <p className="text-muted">{t('events')}</p>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={busy}>{prefs.host ? t('replace') : t('connect')}</Button>
            {prefs.host && <Button variant="secondary" disabled={busy} onClick={() => void save({ url: '' })}>{t('remove')}</Button>}
          </div>
          {secret && <label className="block">{t('once')}
            <input readOnly className={fieldClasses + ' font-mono mt-2'} value={secret} onFocus={e => e.target.select()} />
          </label>}
        </form>
        <div className="space-y-3">
          <label className="block">{t('cleanup')}
            <select className={fieldClasses + ' mt-2'} value={days} onChange={e => setDays(Number(e.target.value))}>
              {[0, 7, 14, 30].map(n => <option value={n} key={n}>{n ? t('days', { n }) : t('off')}</option>)}
            </select>
          </label>
          <p className="text-muted">{t('warning')}</p>
          <Button variant="secondary" disabled={busy || prefs.days === days}
            onClick={() => { if (!days || window.confirm(t('confirm', { n: days }))) void save({ days }); }}>{t('save')}</Button>
        </div>
      </div>}
    </section>
  );
}
