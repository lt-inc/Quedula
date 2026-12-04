'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { Account, Schedule, ScheduleStatus } from '@/lib/api';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import {
  weekdayLabels,
  accountColor,
  dayKey,
  formatTime,
  localTimeZoneName,
  moveToDay,
  rangeTitle,
  sameDay,
  shiftAnchor,
  startOfDay,
  visibleDays,
  visibleRange,
  type CalendarView,
} from '@/lib/calendar';
import { usePrivacyLabel } from '@/lib/privacy';
import { cn, toLocalDatetimeInput } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import Spinner from '@/components/ui/Spinner';

const STATUS_DOT: Record<ScheduleStatus, string> = {
  pending: 'bg-[#9a9fad]',
  publishing: 'bg-action-blue animate-pulse',
  published: 'bg-[#22c55e]',
  failed: 'bg-[#f05252]',
  unconfirmed: 'bg-[#f59e0b]',
  paused: 'bg-[#fbbf24]',
  cancelled: 'bg-[#656a76]',
};

const STATUS_LEGEND: ScheduleStatus[] = ['pending', 'publishing', 'published', 'failed', 'unconfirmed', 'paused', 'cancelled'];

const MONTH_CHIP_LIMIT = 3;
const POLL_MS = 30000;

type Selection = { kind: 'post'; id: string } | { kind: 'day'; key: string } | null;

export default function PublicationCalendar() {
  const t = useTranslations('publicationCalendar');
  const locale = useLocale();
  const privacyLabel = usePrivacyLabel();
  const { formatDate } = useFormatters();
  const fmtTime = (iso: string) => formatTime(iso, locale);
  const weekdays = useMemo(() => weekdayLabels(locale), [locale]);
  const [view, setView] = useState<CalendarView>('month');
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [accountFilter, setAccountFilter] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const days = useMemo(() => visibleDays(anchor, view), [anchor, view]);
  const range = useMemo(() => visibleRange(anchor, view), [anchor, view]);
  const accountIds = useMemo(() => accounts.map((a) => a.id), [accounts]);

  const schedulesPath = useMemo(() => {
    const params = new URLSearchParams({ start: range.start.toISOString(), end: range.end.toISOString() });
    if (accountFilter) params.set('account_id', accountFilter);
    return `/schedules?${params.toString()}`;
  }, [range, accountFilter]);

  const loadSchedules = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      setSchedules(await apiGet<Schedule[]>(schedulesPath));
      setError('');
    } catch (e) {
      if (!silent) setError((e as Error).message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [schedulesPath]);

  useEffect(() => {
    apiGet<Account[]>('/accounts').then(setAccounts).catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    loadSchedules();
  }, [loadSchedules]);

  // Keep statuses fresh while something is waiting to go out.
  useEffect(() => {
    const active = schedules.some((s) => s.status === 'pending' || s.status === 'publishing');
    if (!active) return;
    const timer = setInterval(() => loadSchedules(true), POLL_MS);
    return () => clearInterval(timer);
  }, [schedules, loadSchedules]);

  const byDay = useMemo(() => {
    const map = new Map<string, Schedule[]>();
    for (const s of schedules) {
      const key = dayKey(new Date(s.scheduled_at));
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    }
    return map;
  }, [schedules]);

  const today = startOfDay(new Date());
  const selectedPost = selection?.kind === 'post' ? schedules.find((s) => s.id === selection.id) ?? null : null;
  const selectedDayKey = selection?.kind === 'day' ? selection.key : null;

  function accountLabel(s: Schedule) {
    return `@${s.account_username}`;
  }

  async function reschedule(s: Schedule, when: Date) {
    if (!Number.isFinite(when.getTime()) || when.getTime() <= Date.now()) {
      setNotice({ tone: 'error', text: t('notice.futureTime') });
      return;
    }
    const previous = s.scheduled_at;
    const nextIso = when.toISOString();
    if (s.status !== 'paused' && new Date(previous).getTime() === when.getTime()) return;
    setSavingId(s.id);
    setSchedules((list) => list.map((x) => (x.id === s.id ? { ...x, scheduled_at: nextIso } : x)));
    try {
      const updated = s.status === 'paused'
        ? await apiPost<Schedule>(`/schedules/${s.id}/resume`, { scheduled_at: nextIso })
        : await apiPatch<Schedule>(`/schedules/${s.id}`, { scheduled_at: nextIso });
      setSchedules((list) => list.map((x) => (x.id === s.id ? updated : x)));
      setNotice({ tone: 'ok', text: t('notice.moved', { title: s.video_title, date: formatDate(updated.scheduled_at) }) });
      loadSchedules(true); // the post may have left the visible range
    } catch (e) {
      setSchedules((list) => list.map((x) => (x.id === s.id ? { ...x, scheduled_at: previous } : x)));
      setNotice({ tone: 'error', text: t('notice.rescheduleFailed', { error: (e as Error).message }) });
    } finally {
      setSavingId(null);
    }
  }

  async function cancel(s: Schedule) {
    if (!confirm(t('notice.cancelConfirm', { title: s.video_title }))) return;
    setSavingId(s.id);
    try {
      await apiDelete(`/schedules/${s.id}`);
      setSchedules((list) => list.filter((x) => x.id !== s.id));
      setSelection(null);
      setNotice({ tone: 'ok', text: t('notice.cancelled') });
      void loadSchedules(true);
    } catch (e) {
      setNotice({ tone: 'error', text: (e as Error).message });
    } finally {
      setSavingId(null);
    }
  }

  function canDropOn(day: Date): boolean {
    const s = schedules.find((x) => x.id === draggingId);
    return !!s && moveToDay(s.scheduled_at, day).getTime() > Date.now();
  }

  function renderChip(s: Schedule, detailed: boolean) {
    const draggable = s.status === 'pending' && savingId !== s.id;
    const selected = selectedPost?.id === s.id;
    return (
      <button
        key={s.id}
        type="button"
        data-testid="calendar-post"
        data-status={s.status}
        draggable={draggable}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', s.id);
          e.dataTransfer.effectAllowed = 'move';
          setDraggingId(s.id);
        }}
        onDragEnd={() => {
          setDraggingId(null);
          setDropKey(null);
        }}
        onClick={() => setSelection({ kind: 'post', id: s.id })}
        title={t(draggable ? 'chipTitleDrag' : 'chipTitle', { time: fmtTime(s.scheduled_at), account: accountLabel(s), title: s.video_title })}
        className={cn(
          'w-full text-left rounded-subtle border-l-2 px-1.5 py-1 text-[11px] leading-tight transition-colors',
          'bg-[rgba(178,182,189,0.06)] hover:bg-[rgba(178,182,189,0.14)]',
          selected && 'ring-1 ring-action-blue',
          draggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
          draggingId === s.id && 'opacity-40',
          savingId === s.id && 'animate-pulse',
        )}
        style={{ borderLeftColor: accountColor(accountIds, s.account_id) }}
      >
        <span className="flex items-center gap-1 min-w-0">
          <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', STATUS_DOT[s.status] ?? STATUS_DOT.pending)} />
          <span className="text-text-helper shrink-0">{fmtTime(s.scheduled_at)}</span>
        </span>
        <span className="block text-text-secondary truncate">{s.video_title}</span>
        {detailed && (
          <span className="block mt-0.5 text-text-helper truncate">
            {accountLabel(s)} · {privacyLabel(s.platform === 'youtube' ? s.youtube_privacy ?? '' : s.privacy_level)}
          </span>
        )}
      </button>
    );
  }

  function renderDay(day: Date, index: number) {
    const key = dayKey(day);
    const items = byDay.get(key) ?? [];
    const outside = view === 'month' && day.getMonth() !== anchor.getMonth();
    const isToday = sameDay(day, today);
    const isPast = day < today;
    const droppable = draggingId !== null && canDropOn(day);
    const limit = view === 'month' ? MONTH_CHIP_LIMIT : Infinity;
    const shown = items.slice(0, limit);
    const hidden = items.length - shown.length;
    const label = day.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });

    return (
      <div
        key={key}
        role="gridcell"
        aria-label={t('dayLabel', { label, count: items.length })}
        data-testid="calendar-day"
        data-date={key}
        onDragOver={(e) => {
          if (!droppable) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (dropKey !== key) setDropKey(key);
        }}
        onDragLeave={() => dropKey === key && setDropKey(null)}
        onDrop={(e) => {
          e.preventDefault();
          const id = e.dataTransfer.getData('text/plain') || draggingId;
          const s = schedules.find((x) => x.id === id);
          setDraggingId(null);
          setDropKey(null);
          if (s && s.status === 'pending') reschedule(s, moveToDay(s.scheduled_at, day));
        }}
        className={cn(
          'min-w-0 border-border-subtle p-1.5 flex flex-col gap-1 transition-colors',
          view === 'month' ? 'min-h-[92px] sm:min-h-[112px]' : 'min-h-[64px] sm:min-h-[260px]',
          view === 'month' ? index % 7 !== 6 && 'border-r' : index % 7 !== 6 && 'sm:border-r',
          view === 'month' ? index >= 7 && 'border-t' : index > 0 && 'border-t sm:border-t-0',
          (outside || isPast) && 'bg-[rgba(13,14,18,0.45)]',
          selectedDayKey === key && 'bg-[rgba(16,96,255,0.08)]',
          dropKey === key && 'bg-[rgba(16,96,255,0.18)] outline outline-1 outline-action-blue',
          draggingId !== null && !droppable && 'opacity-60',
        )}
      >
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => setSelection({ kind: 'day', key })}
            className={cn(
              'text-xs w-6 h-6 rounded-full inline-flex items-center justify-center hover:bg-[rgba(178,182,189,0.12)]',
              isToday ? 'bg-action-blue text-white hover:bg-action-blue' : outside ? 'text-[#404450]' : 'text-text-secondary',
            )}
            aria-label={t('showPostsFor', { label })}
          >
            {day.getDate()}
          </button>
          {view === 'week' && (
            <span className="sm:hidden mr-auto text-xs text-text-helper">
              {day.toLocaleDateString(locale, { weekday: 'long' })}
            </span>
          )}
          {items.length > 0 && view === 'month' && (
            <span className="sm:hidden text-[10px] text-text-helper">{items.length}</span>
          )}
        </div>
        <div className={cn('flex flex-col gap-1', view === 'month' && 'hidden sm:flex')}>
          {shown.map((s) => renderChip(s, view === 'week'))}
          {hidden > 0 && (
            <button
              type="button"
              onClick={() => setSelection({ kind: 'day', key })}
              className="text-[11px] text-link-blue hover:underline text-left px-1"
            >
              {t('more', { count: hidden })}
            </button>
          )}
        </div>
        {view === 'month' && items.length > 0 && (
          <button
            type="button"
            onClick={() => setSelection({ kind: 'day', key })}
            className="sm:hidden flex flex-wrap gap-0.5"
            aria-label={t('showCountPostsFor', { count: items.length, label })}
          >
            {items.map((s) => (
              <span key={s.id} className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: accountColor(accountIds, s.account_id) }} />
            ))}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_280px] gap-6 items-start">
      <Card padding="none" className="overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-3 justify-between p-4 border-b border-border-subtle">
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setAnchor((a) => shiftAnchor(a, view, -1))}>
              <span aria-hidden>‹</span>
              <span className="sr-only">{t(`previous.${view}`)}</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setAnchor(startOfDay(new Date()))}>
              {t('today')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setAnchor((a) => shiftAnchor(a, view, 1))}>
              <span aria-hidden>›</span>
              <span className="sr-only">{t(`next.${view}`)}</span>
            </Button>
            <h2 className="text-base font-semibold text-text-light ml-1" data-testid="calendar-title">
              {rangeTitle(anchor, view, locale)}
            </h2>
            {loading && <Spinner size={14} color="#656a76" />}
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <select
              aria-label={t('filterAccount')}
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="flex-1 sm:flex-none min-w-0 text-sm bg-surface-darkest border border-border-subtle rounded-standard px-2 py-1.5 text-text-secondary"
            >
              <option value="">{t('allAccounts')}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.tiktok_nickname ? `${a.tiktok_nickname} (@${a.tiktok_username})` : `@${a.tiktok_username}`}
                </option>
              ))}
            </select>
            <div role="group" aria-label={t('viewGroup')} className="inline-flex rounded-standard border border-border-subtle overflow-hidden">
              {(['month', 'week'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={cn(
                    'text-sm px-3 py-1.5 capitalize transition-colors',
                    view === v ? 'bg-[rgba(178,182,189,0.14)] text-text-light' : 'text-text-helper hover:text-text-secondary',
                  )}
                >
                  {t(`view.${v}`)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && <p className="text-sm text-[#f87171] px-4 pt-3">{error}</p>}
        {notice && (
          <div
            role="status"
            className={cn(
              'mx-4 mt-3 text-sm rounded-standard px-3 py-2 flex items-start justify-between gap-3',
              notice.tone === 'ok' ? 'bg-[rgba(34,197,94,0.1)] text-[#4ade80]' : 'bg-[rgba(240,82,82,0.1)] text-[#f87171]',
            )}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100" aria-label={t('notice.dismiss')}>
              ×
            </button>
          </div>
        )}

        {/* Grid */}
        <div className="p-4">
          <div role="grid" aria-label={t('gridLabel')} className="border border-border-subtle rounded-standard overflow-hidden">
            <div role="row" className={cn('grid-cols-7 border-b border-border-subtle bg-[rgba(13,14,18,0.45)]', view === 'week' ? 'hidden sm:grid' : 'grid')}>
              {weekdays.map((d) => (
                <div key={d} role="columnheader" className="text-[11px] uppercase tracking-wide text-text-helper px-2 py-1.5">
                  {d}
                </div>
              ))}
            </div>
            <div role="row" className={cn('grid', view === 'week' ? 'grid-cols-1 sm:grid-cols-7' : 'grid-cols-7')}>
              {days.map(renderDay)}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 mt-3">
            <div className="flex flex-wrap items-center gap-3">
              {STATUS_LEGEND.map((status) => (
                <span key={status} className="inline-flex items-center gap-1.5 text-[11px] text-text-helper">
                  <span className={cn('w-1.5 h-1.5 rounded-full', STATUS_DOT[status])} />
                  {t(`status.${status}`)}
                </span>
              ))}
            </div>
            <p className="text-[11px] text-text-helper">
              {t('timesIn', { timeZone: localTimeZoneName(t('localTime')) })}
            </p>
          </div>
        </div>
      </Card>

      {/* Side panel */}
      <aside className="xl:sticky xl:top-20 grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
        {accounts.length > 0 && (
          <Card padding="md">
            <h3 className="text-sm font-semibold text-text-light mb-3">{t('accounts')}</h3>
            <ul className="space-y-2">
              {accounts.map((a) => (
                <li key={a.id} className="flex items-center gap-2 text-sm min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: accountColor(accountIds, a.id) }} />
                  <span className="text-text-secondary truncate">{a.tiktok_nickname || a.tiktok_username}</span>
                  <span className="text-text-helper truncate">@{a.tiktok_username}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card padding="md">
          {selectedPost ? (
            <PostDetails
              key={selectedPost.id}
              schedule={selectedPost}
              color={accountColor(accountIds, selectedPost.account_id)}
              saving={savingId === selectedPost.id}
              onReschedule={(when) => reschedule(selectedPost, when)}
              onCancel={() => cancel(selectedPost)}
              onClose={() => setSelection(null)}
            />
          ) : selectedDayKey ? (
            <DayList
              dayKeyValue={selectedDayKey}
              items={byDay.get(selectedDayKey) ?? []}
              accountIds={accountIds}
              onSelect={(id) => setSelection({ kind: 'post', id })}
            />
          ) : (
            <div className="text-sm text-text-helper space-y-3">
              <p>{t('selectHint')}</p>
              {!loading && schedules.length === 0 && (
                <p>
                  {t.rich(view === 'month' ? 'nothingMonth' : 'nothingWeek', {
                    link: (chunks) => <Link href="/schedule" className="text-link-blue hover:underline">{chunks}</Link>,
                  })}
                </p>
              )}
            </div>
          )}
        </Card>
      </aside>
    </div>
  );
}

function DayList({
  dayKeyValue,
  items,
  accountIds,
  onSelect,
}: {
  dayKeyValue: string;
  items: Schedule[];
  accountIds: string[];
  onSelect: (id: string) => void;
}) {
  const t = useTranslations('publicationCalendar');
  const locale = useLocale();
  const [y, m, d] = dayKeyValue.split('-').map(Number);
  const title = new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <div>
      <h3 className="text-sm font-semibold text-text-light mb-3">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-text-helper">{t('noPostsDay')}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onSelect(s.id)}
                className="w-full text-left rounded-standard border-l-2 px-2 py-1.5 bg-[rgba(178,182,189,0.06)] hover:bg-[rgba(178,182,189,0.14)]"
                style={{ borderLeftColor: accountColor(accountIds, s.account_id) }}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-xs text-text-helper">{formatTime(s.scheduled_at, locale)} · @{s.account_username}</span>
                  <Badge status={s.status} platform={s.platform} />
                </span>
                <span className="block text-sm text-text-secondary truncate mt-0.5">{s.video_title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PostDetails({
  schedule: s,
  color,
  saving,
  onReschedule,
  onCancel,
  onClose,
}: {
  schedule: Schedule;
  color: string;
  saving: boolean;
  onReschedule: (when: Date) => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('publicationCalendar.details');
  const privacyLabel = usePrivacyLabel();
  const { formatDate } = useFormatters();
  const [when, setWhen] = useState(() => toLocalDatetimeInput(s.scheduled_at));
  const editable = s.status === 'pending' || s.status === 'paused';
  const changed = when !== toLocalDatetimeInput(s.scheduled_at);

  return (
    <div data-testid="calendar-post-details">
      <div className="flex items-start justify-between gap-2 mb-3">
        <h3 className="text-sm font-semibold text-text-light break-words">{s.video_title}</h3>
        <button type="button" onClick={onClose} className="text-text-helper hover:text-text-secondary" aria-label={t('close')}>
          ×
        </button>
      </div>
      <dl className="space-y-2 text-sm">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-text-helper">{t('status')}</dt>
          <dd><Badge status={s.status} platform={s.platform} /></dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-text-helper">{t('platform')}</dt>
          <dd className="text-text-secondary">{s.platform === 'youtube' ? 'YouTube' : 'TikTok'}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-text-helper">{t('account')}</dt>
          <dd className="flex items-center gap-1.5 text-text-secondary min-w-0">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
            <span className="truncate">@{s.account_username}</span>
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-text-helper">{t('publishTime')}</dt>
          <dd className="text-text-secondary">{formatDate(s.scheduled_at)}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-text-helper">{t('whoCanView')}</dt>
          <dd className="text-text-secondary">{privacyLabel(s.platform === 'youtube' ? s.youtube_privacy ?? '' : s.privacy_level)}</dd>
        </div>
      </dl>
      {s.caption && (
        <p className="text-xs text-text-secondary whitespace-pre-wrap break-words mt-3 p-2 rounded-standard bg-[rgba(13,14,18,0.45)] max-h-40 overflow-auto">
          {s.caption}
        </p>
      )}
      {s.status === 'publishing' && (
        <p className="text-xs text-text-helper mt-3">
          {t('processing')}
        </p>
      )}
      {s.error_message && (
        <p className={cn('text-xs mt-3 break-words', s.status === 'unconfirmed' ? 'text-[#fbbf24]' : 'text-[#f87171]')}>
          {s.error_message}
        </p>
      )}

      {editable && (
        <div className="mt-4 pt-4 border-t border-border-subtle space-y-3">
          <label className="block text-xs text-text-helper">
            {t('moveTo')}
            <input
              type="datetime-local"
              value={when}
              min={toLocalDatetimeInput()}
              onChange={(e) => setWhen(e.target.value)}
              className="mt-1 w-full text-sm bg-surface-darkest border border-border-subtle rounded-standard px-2 py-1.5 text-text-secondary"
            />
          </label>
          <div className="flex items-center gap-2">
            <Button size="sm" loading={saving} disabled={(!changed && s.status !== 'paused') || !when} onClick={() => onReschedule(new Date(when))}>
              {t(s.status === 'paused' ? 'resume' : 'reschedule')}
            </Button>
            <Button size="sm" variant="danger" disabled={saving} onClick={onCancel}>
              {t('cancelPost')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
