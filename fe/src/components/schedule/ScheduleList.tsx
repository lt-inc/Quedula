'use client';

/*
 * The publication queue: every post with its hour and its state, hairline-parted.
 * `upcoming` narrows it to what is still going out (soonest first) before `limit` applies.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { Schedule } from '@/lib/api';
import { apiGet, apiDelete } from '@/lib/api';
import { usePrivacyLabel } from '@/lib/privacy';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import EmptyState from '@/components/ui/EmptyState';
import HelpTip from '@/components/ui/HelpTip';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';

interface ScheduleListProps {
  onChange?: (items: Schedule[]) => void;
  /** Show at most this many posts (applied after `upcoming` filtering and sorting). */
  limit?: number;
  /** Bump to reload. */
  refreshKey?: number;
  /**
   * Only what is still going out: publishing posts, and pending posts whose time is now or later,
   * sorted soonest first. Without it the list keeps the API's order.
   */
  upcoming?: boolean;
}

const POLL_MS = 15000;

function requestedPrivacy(s: Schedule): string {
  return s.platform === 'youtube' ? s.youtube_privacy ?? '' : s.privacy_level;
}

function selectVisible(data: Schedule[], upcoming: boolean, limit?: number): Schedule[] {
  let list = data;
  if (upcoming) {
    const now = Date.now();
    list = data
      .filter(
        (s) =>
          s.status === 'publishing' ||
          (s.status === 'pending' && new Date(s.scheduled_at).getTime() >= now),
      )
      .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
  }
  return limit ? list.slice(0, limit) : list;
}

export default function ScheduleList({ onChange, limit, refreshKey, upcoming = false }: ScheduleListProps) {
  const t = useTranslations('scheduleList');
  const tq = useTranslations('scheduleQueue');
  const tu = useTranslations('ui');
  const locale = useLocale();
  const pathname = usePathname();
  const privacyLabel = usePrivacyLabel();
  const { toast } = useToast();
  const [all, setAll] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toCancel, setToCancel] = useState<Schedule | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (!loading && !error) onChange?.(all);
  }, [all, loading, error, onChange]);

  const schedules = useMemo(() => selectVisible(all, upcoming, limit), [all, upcoming, limit]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setAll(await apiGet<Schedule[]>('/schedules'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  // Poll only while something is waiting to go out.
  useEffect(() => {
    const hasActive = all.some((s) => s.status === 'pending' || s.status === 'publishing');
    if (!hasActive || loading) return;
    const interval = setInterval(async () => {
      try {
        setAll(await apiGet<Schedule[]>('/schedules'));
      } catch {
        // silent: keep the data on screen when a poll fails
      }
    }, POLL_MS);
    return () => clearInterval(interval);
  }, [all, loading]);

  async function confirmCancel() {
    if (!toCancel) return;
    const id = toCancel.id;
    setCancelling(true);
    try {
      await apiDelete(`/schedules/${id}`);
      setAll((prev) => prev.filter((s) => s.id !== id));
      toast(tq('cancelled'));
      setToCancel(null);
    } catch (e) {
      toast((e as Error).message, 'error');
      setToCancel(null);
    } finally {
      setCancelling(false);
    }
  }

  if (loading) {
    return <SkeletonRows rows={Math.min(limit ?? 4, 4)} />;
  }

  if (error) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 py-6">
        <p className="text-sm text-error">{tu('loadError')}</p>
        <p className="text-xs text-muted">{error}</p>
        <Button variant="secondary" size="sm" onClick={load}>
          {tu('retry')}
        </Button>
      </div>
    );
  }

  if (schedules.length === 0) {
    const onSchedulePage = pathname === '/schedule';
    return (
      <EmptyState
        compact
        title={upcoming ? tq('emptyUpcomingTitle') : tq('emptyTitle')}
        body={upcoming ? tq('emptyUpcomingBody') : tq('emptyBody')}
        action={
          onSchedulePage ? undefined : (
            <Button variant="secondary" size="sm" href="/schedule">
              {tq('emptyAction')}
            </Button>
          )
        }
      />
    );
  }

  const hour = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = (iso: string) => {
    const d = new Date(iso);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' }),
    });
  };

  return (
    <>
      <ol className="divide-y divide-rule">
        {schedules.map((s) => {
          const canCancel = s.status === 'pending' || s.status === 'paused';
          const showActual =
            s.platform === 'youtube' && s.youtube_privacy_actual && s.youtube_privacy_actual !== s.youtube_privacy;
          return (
            <li key={s.id} data-testid="queue-row" data-status={s.status} className="flex flex-wrap sm:flex-nowrap items-start gap-x-4 gap-y-2 py-3">
              {/* The hour leads the row. */}
              <time dateTime={s.scheduled_at} className="w-20 shrink-0 flex flex-col tabular-nums">
                <span className="text-lg text-ink leading-tight">{hour(s.scheduled_at)}</span>
                <span className="text-xs text-muted">{day(s.scheduled_at)}</span>
              </time>

              <div className="flex-1 min-w-[12rem] sm:min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-ink truncate min-w-0">{s.video_title}</span>
                  <Badge status={s.status} platform={s.platform} />
                  {s.status === 'unconfirmed' && s.error_message && (
                    <HelpTip>{s.error_message}</HelpTip>
                  )}
                </div>
                <div className="flex items-center gap-x-3 gap-y-1 mt-1 flex-wrap text-xs text-muted">
                  <span>{s.platform === 'youtube' ? 'YouTube' : 'TikTok'}</span>
                  <span>{s.platform === 'youtube' ? s.account_username : `@${s.account_username}`}</span>
                  <span>{privacyLabel(requestedPrivacy(s))}</span>
                  {showActual && (
                    <span className="inline-flex items-center gap-1.5 text-warning">
                      {t('privacyActual', { privacy: privacyLabel(s.youtube_privacy_actual!) })}
                      <HelpTip>{t('privacyActualHint')}</HelpTip>
                    </span>
                  )}
                  {s.platform === 'youtube' && s.youtube_url && (
                    <a
                      href={s.youtube_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-ink-2 underline decoration-rule-2 underline-offset-2 hover:text-accent hover:decoration-accent transition-colors duration-micro"
                    >
                      {t('openOnYoutube')}
                    </a>
                  )}
                </div>
                {s.status === 'publishing' && (
                  <p className="text-xs text-muted mt-1">
                    {s.platform === 'youtube' ? t('processingYoutube') : t('processingTiktok')}
                  </p>
                )}
                {s.error_message && s.status !== 'unconfirmed' && (
                  <p className="text-xs mt-1 text-error break-words" title={s.error_message}>
                    {s.error_message}
                  </p>
                )}
              </div>

              {(s.status === 'failed' || canCancel) && (
                <div className="shrink-0 flex items-center gap-2 pl-24 sm:pl-0">
                  {s.status === 'failed' && (
                    <Button variant="secondary" size="sm" href={`/schedule?video=${encodeURIComponent(s.video_id)}`}>
                      {tq('scheduleAgain')}
                    </Button>
                  )}
                  {canCancel && (
                    <Button variant="danger" size="sm" onClick={() => setToCancel(s)}>
                      {t('cancel')}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <ConfirmDialog
        open={toCancel !== null}
        tone="danger"
        title={t('cancelConfirm')}
        body={toCancel ? tq('cancelBody', { title: toCancel.video_title }) : undefined}
        confirmLabel={t('cancel')}
        cancelLabel={tq('keep')}
        loading={cancelling}
        onConfirm={confirmCancel}
        onCancel={() => setToCancel(null)}
      />
    </>
  );
}
