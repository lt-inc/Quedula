'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { Account, Schedule, Video } from '@/lib/api';
import { apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import Card, { CardHeader } from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import PageHeader from '@/components/ui/PageHeader';
import EmptyState from '@/components/ui/EmptyState';
import Skeleton, { SkeletonRows } from '@/components/ui/Skeleton';
import AuthGuard from '@/components/auth/AuthGuard';
import { useAuth } from '@/lib/auth';
import AccountCard from '@/components/accounts/AccountCard';
import ConnectButton from '@/components/accounts/ConnectButton';
import RecentReels from '@/components/library/RecentReels';
import ScheduleList from '@/components/schedule/ScheduleList';

interface Stats {
  accounts: number;
  videos: number;
  schedules: number;
}

type StepState = 'done' | 'current' | 'todo';

export default function DashboardPage() {
  const t = useTranslations('dashboard');
  const tu = useTranslations('ui');
  const cinema = useTranslations('cinema');
  const [videos, setVideos] = useState<Video[]>([]);
  const [queue, setQueue] = useState<Schedule[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { user, refreshUser } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!user || window.location.search) return;
    try {
      const path = sessionStorage.getItem('q.return');
      sessionStorage.removeItem('q.return');
      if (path && ['/api-access', '/clips', '/library'].includes(path)) router.replace(path);
    } catch { /* Storage is optional. */ }
  }, [router, user]);
  const [resending, setResending] = useState(false);
  const tb = useTranslations('dashboardBanner');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // The YouTube/TikTok OAuth callbacks redirect here with ?account_added=true or ?error=<code>.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get('error');
    if (params.get('account_added') === 'true') {
      setBanner({ tone: 'ok', text: tb('accountAdded') });
    } else if (error) {
      const known = ['youtube_not_configured', 'youtube_channel_count', 'callback_failed', 'missing_code', 'missing_state', 'expired_state'];
      setBanner({
        tone: 'error',
        text: known.includes(error) ? tb(`errors.${error}` as 'errors.callback_failed') : tb('errors.other', { code: error }),
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setLoading(true);
    setLoadFailed(false);
    Promise.all([
      apiGet<Account[]>('/accounts'),
      apiGet<Video[]>('/videos'),
      apiGet<Schedule[]>('/schedules'),
    ])
      .then(([accs, vids, scheds]) => {
        setAccounts(accs.slice(0, 3));
        setVideos(vids);
        setQueue(scheds);
        setStats({
          accounts: accs.length,
          videos: vids.length,
          schedules: scheds.length,
        });
      })
      .catch(() => {
        setLoadFailed(true);
      })
      .finally(() => setLoading(false));
  }, [attempt]);

  const figures = stats
    ? [
        { label: t('stats.accounts'), value: stats.accounts },
        { label: t('stats.videos'), value: stats.videos },
        { label: t('stats.pending'), value: queue.filter(s => s.status === 'pending').length },
        { label: t('stats.published'), value: queue.filter(s => s.status === 'published').length },
      ]
    : [];

  // Onboarding: Connect an account, then upload a video, then schedule a post.
  const stepsDone = stats ? [stats.accounts > 0, stats.videos > 0, stats.schedules > 0] : [];
  const currentStep = stepsDone.indexOf(false);
  const showOnboarding = !!stats && currentStep !== -1;
  const stepState = (i: number): StepState =>
    stepsDone[i] ? 'done' : i === currentStep ? 'current' : 'todo';

  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-6 py-10">
        <PageHeader
          title={t('title')}
          actions={
            <>
              <Button variant="secondary" href="/upload">{t('uploadVideo')}</Button>
              <Button variant="primary" href="/schedule">＋ {cinema('create')}</Button>
            </>
          }
        />

        {banner && (
          <div
            role={banner.tone === 'ok' ? 'status' : 'alert'}
            className={cn(
              'mb-6 bg-paper-2 px-4 py-3 flex items-start gap-3 text-sm',
              banner.tone === 'ok' ? 'text-success' : 'text-error',
            )}
          >
            <p className="flex-1 min-w-0">{banner.text}</p>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label={tu('close')}
              className="shrink-0 -m-1 p-1 text-muted hover:text-ink transition-colors duration-micro"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        )}

        {/* Email verification */}
        {user && !user.email_verified && (
          <div className="mb-6 bg-paper-2 px-4 py-3 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-warning">{t('verifyBanner.title')}</p>
              <p className="text-xs text-muted mt-1">{t('verifyBanner.body')}</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              loading={resending}
              onClick={async () => {
                setResending(true);
                try {
                  await apiPost('/auth/resend-verification', {});
                  await refreshUser();
                } catch {}
                setResending(false);
              }}
            >
              {resending ? t('verifyBanner.sending') : t('verifyBanner.resend')}
            </Button>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-2 md:grid-cols-4 border-y border-rule mb-8" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={cn('py-5 px-4 space-y-3', figureEdge(i))}>
                <Skeleton className="h-9 w-14" />
                <Skeleton className="h-3 w-28" />
              </div>
            ))}
          </div>
        ) : loadFailed ? (
          <div className="mb-8 bg-paper-2 px-4 py-3 flex flex-wrap items-center justify-between gap-4">
            <p role="alert" className="text-sm text-error">{tu('loadError')}</p>
            <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              {tu('retry')}
            </Button>
          </div>
        ) : null}

        {/* Onboarding checklist, until the first post is scheduled */}
        {showOnboarding && (
          <section aria-labelledby="onboarding-title" className="mb-8 lt-card p-5">
            <h2 id="onboarding-title" className="text-lg text-ink">{t('onboarding.title')}</h2>
            <ol className="mt-4 divide-y divide-rule">
              {(['connect', 'upload', 'schedule'] as const).map((key, i) => {
                const state = stepState(i);
                return (
                  <li
                    key={key}
                    aria-current={state === 'current' ? 'step' : undefined}
                    className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4"
                  >
                    <span
                      className={cn(
                        'num text-sm w-5 shrink-0',
                        state === 'current' ? 'text-accent' : 'text-muted',
                      )}
                    >
                      {i + 1}
                    </span>
                    <div className="flex-1 min-w-[12rem]">
                      <p className={cn('text-sm font-medium', state === 'todo' ? 'text-muted' : 'text-ink')}>
                        {t(`onboarding.${key}.title`)}
                      </p>
                      {state === 'current' && (
                        <p className="text-xs text-muted mt-1">{t(`onboarding.${key}.body`)}</p>
                      )}
                    </div>
                    {state === 'done' && <span className="text-xs text-success">{t('onboarding.done')}</span>}
                    {state === 'todo' && <span className="text-xs text-muted">{t('onboarding.todo')}</span>}
                    {state === 'current' && (
                      <div className="flex flex-wrap items-center gap-2">
                        {key === 'connect' && (
                          <>
                            <ConnectButton platform="tiktok" size="sm" />
                            <ConnectButton platform="youtube" size="sm" />
                          </>
                        )}
                        {key === 'upload' && (
                          <Button variant="secondary" size="sm" href="/upload">{t('videos.upload')}</Button>
                        )}
                        {key === 'schedule' && (
                          <Button variant="secondary" size="sm" href="/schedule">{t('schedules.schedule')}</Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {videos.length > 0 && <RecentReels videos={videos} schedules={queue} />}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* The publication queue leads: what goes out next, and when */}
          <Card as="section" padding="md" className="lg:col-span-2">
            <CardHeader
              title={t('schedules.title')}
              action={
                <Button variant="ghost" size="sm" href="/schedule">{t('schedules.schedule')}</Button>
              }
            />
            <ScheduleList limit={5} upcoming onChange={setQueue} />
          </Card>

          <div className="flex flex-col gap-6">
            {/* Connected accounts */}
            <Card as="section" padding="md">
              <CardHeader title={t('accounts.title')} />
              {loading ? (
                <SkeletonRows rows={2} />
              ) : loadFailed ? (
                <p className="text-sm text-muted">{tu('loadError')}</p>
              ) : accounts.length === 0 ? (
                <EmptyState
                  compact
                  className="pt-0"
                  title={t('accounts.none')}
                  action={
                    <div className="flex flex-wrap items-center gap-2">
                      <ConnectButton platform="tiktok" size="sm" />
                      <ConnectButton platform="youtube" size="sm" />
                    </div>
                  }
                />
              ) : (
                <>
                  <ul className="divide-y divide-rule -mt-4">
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
                  <div className="flex flex-wrap items-center gap-2 pt-4 border-t border-rule">
                    <ConnectButton platform="tiktok" variant="ghost" size="sm" />
                    <ConnectButton platform="youtube" variant="ghost" size="sm" />
                    {stats && stats.accounts > 3 && (
                      <Link
                        href="/accounts"
                        className="ml-auto text-sm text-ink-2 hover:text-accent transition-colors duration-micro"
                      >
                        {t('accounts.viewAll', { count: stats.accounts })}
                      </Link>
                    )}
                  </div>
                </>
              )}
            </Card>
          </div>
        </div>
        {stats && (
          <dl className="grid grid-cols-2 md:grid-cols-4 border-y border-rule mt-8">
            {figures.map((f, i) => (
              <div key={f.label} className={cn('py-5 px-4 flex flex-col-reverse gap-2', figureEdge(i))}>
                <dt className="text-sm text-muted break-words">{f.label}</dt>
                <dd className="fig text-figure text-ink">{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </AuthGuard>
  );
}

/** Hairlines between the four figures: two columns on a phone, four from md. */
function figureEdge(i: number) {
  return cn(
    i % 2 === 1 && 'border-l border-rule',
    i >= 2 && 'border-t border-rule md:border-t-0',
    i === 2 && 'md:border-l',
  );
}
