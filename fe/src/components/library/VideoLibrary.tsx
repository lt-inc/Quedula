'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { apiDelete, apiGet, type Schedule, type ScheduleStatus, type Platform, type Video } from '@/lib/api';
import { cn, formatDuration } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import EmptyState from '@/components/ui/EmptyState';
import Skeleton from '@/components/ui/Skeleton';
import { fieldClasses, labelClasses } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import VideoModal from './VideoModal';

const SORTS = ['newest', 'oldest', 'name'] as const;
const FILTERS = ['all', 'unscheduled', 'scheduled', 'published'] as const;
type Sort = (typeof SORTS)[number];
type Filter = (typeof FILTERS)[number];

/** Where a video stands in the publication queue, worked out from /schedules on the client. */
type PubState =
  | { kind: 'none' }
  | { kind: 'scheduled'; at: string; status: ScheduleStatus; platform: Platform }
  | { kind: 'published'; status: ScheduleStatus; platform: Platform };

const UPCOMING: ScheduleStatus[] = ['pending', 'publishing', 'paused'];
const DONE: ScheduleStatus[] = ['published', 'unconfirmed'];

function pubStates(schedules: Schedule[]): Map<string, PubState> {
  const out = new Map<string, PubState>();
  for (const s of schedules) {
    const cur = out.get(s.video_id);
    if (UPCOMING.includes(s.status)) {
      // The next post in the queue wins over anything already out.
      if (!cur || cur.kind !== 'scheduled' || s.scheduled_at < cur.at) {
        out.set(s.video_id, { kind: 'scheduled', at: s.scheduled_at, status: s.status, platform: s.platform });
      }
    } else if (DONE.includes(s.status) && !cur) {
      out.set(s.video_id, { kind: 'published', status: s.status, platform: s.platform });
    } else if (s.status === 'published' && cur?.kind === 'published' && cur.status !== 'published') {
      out.set(s.video_id, { kind: 'published', status: s.status, platform: s.platform });
    }
  }
  return out;
}

function pick<T extends string>(raw: string | null, allowed: readonly T[]): T {
  return allowed.includes(raw as T) ? (raw as T) : allowed[0];
}

export function VideoLibrarySkeleton({ tiles = 10 }: { tiles?: number }) {
  return (
    <div aria-busy="true">
      <div className="flex flex-wrap items-end gap-3 mb-6">
        <Skeleton className="h-10 w-full sm:w-72" />
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-10 w-40" />
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-4 gap-y-6">
        {Array.from({ length: tiles }, (_, i) => (
          <li key={i} className="p-2">
            <Skeleton className="aspect-[9/16] w-full" />
            <Skeleton className="h-3 w-3/4 mt-3" />
            <Skeleton className="h-3 w-1/2 mt-2" />
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function VideoLibrary() {
  const t = useTranslations('videoLibrary');
  const tui = useTranslations('ui');
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const [videos, setVideos] = useState<Video[] | null>(null);
  const [states, setStates] = useState<Map<string, PubState> | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  const sort = pick<Sort>(params.get('sort'), SORTS);
  const filter = pick<Filter>(params.get('show'), FILTERS);
  const [query, setQuery] = useState(params.get('q') ?? '');

  // Search, sort and filter live in the URL so a reload or a shared link keeps them.
  const setParam = useCallback(
    (key: string, value: string, fallback = '') => {
      const next = new URLSearchParams(window.location.search);
      if (!value || value === fallback) next.delete(key);
      else next.set(key, value);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  useEffect(() => {
    const h = setTimeout(() => {
      if ((new URLSearchParams(window.location.search).get('q') ?? '') !== query.trim()) setParam('q', query.trim());
    }, 250);
    return () => clearTimeout(h);
  }, [query, setParam]);

  useEffect(() => {
    let alive = true;
    setError('');
    setVideos(null);
    Promise.all([
      apiGet<Video[]>('/videos'),
      // The queue only adds badges; the library still shows if it fails.
      apiGet<Schedule[]>('/schedules').catch(() => null),
    ])
      .then(([vs, ss]) => {
        if (!alive) return;
        setVideos(vs);
        setStates(ss ? pubStates(ss) : null);
      })
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [attempt]);

  const stateOf = useCallback((id: string): PubState => states?.get(id) ?? { kind: 'none' }, [states]);

  const shown = useMemo(() => {
    if (!videos) return [];
    const needle = query.trim().toLocaleLowerCase();
    const list = videos.filter((v) => {
      if (needle && !v.title.toLocaleLowerCase().includes(needle)) return false;
      if (filter === 'all' || !states) return true;
      const k = stateOf(v.id).kind;
      return filter === 'unscheduled' ? k === 'none' : k === filter;
    });
    return list.sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title);
      const d = a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
      return sort === 'oldest' ? d : -d;
    });
  }, [videos, query, filter, sort, states, stateOf]);

  const openIndex = openId ? shown.findIndex((v) => v.id === openId) : -1;
  const lastOpened = useRef<string | null>(null);

  function openVideo(id: string) {
    lastOpened.current = id;
    setOpenId(id);
  }

  function closeVideo() {
    const id = openId ?? lastOpened.current;
    setOpenId(null);
    // Return focus to the card of the video that was on screen last.
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-video-card="${id}"]`)?.focus();
    });
  }

  function toggle(id: string) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const unscheduled = shown.filter((v) => stateOf(v.id).kind === 'none');

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    const results = await Promise.allSettled(pendingDelete.map((id) => apiDelete(`/videos/${id}`)));
    const gone = new Set(pendingDelete.filter((_, i) => results[i].status === 'fulfilled'));
    const failed = pendingDelete.length - gone.size;
    setVideos((vs) => vs?.filter((v) => !gone.has(v.id)) ?? vs);
    setSelected((cur) => new Set(Array.from(cur).filter((id) => !gone.has(id))));
    if (openId && gone.has(openId)) setOpenId(null);
    setDeleting(false);
    setPendingDelete(null);
    if (gone.size) toast(t('deleted', { count: gone.size }));
    if (failed) toast(t('deleteFailed', { count: failed }), 'error');
  }

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3 py-12" role="alert">
        <p className="text-base text-ink">{tui('loadError')}</p>
        <p className="text-sm text-error">{error}</p>
        <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
          {tui('retry')}
        </Button>
      </div>
    );
  }
  if (!videos) return <VideoLibrarySkeleton />;
  if (videos.length === 0) {
    return (
      <EmptyState
        title={t('emptyTitle')}
        body={t('emptyBody')}
        action={
          <Button variant="secondary" href="/upload">
            {t('emptyAction')}
          </Button>
        }
      />
    );
  }

  const queued = pendingDelete?.filter((id) => stateOf(id).kind === 'scheduled').length ?? 0;
  const filtered = query.trim() !== '' || filter !== 'all';

  return (
    <>
      <div className="flex flex-wrap items-end gap-3 mb-6">
        <label className="flex flex-col gap-1.5 w-full sm:w-72">
          <span className={labelClasses}>{t('searchLabel')}</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className={fieldClasses}
          />
        </label>
        <label className="flex flex-col gap-1.5 w-40">
          <span className={labelClasses}>{t('sortLabel')}</span>
          <select value={sort} onChange={(e) => setParam('sort', e.target.value, 'newest')} className={fieldClasses}>
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`sort.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 w-44">
          <span className={labelClasses}>{t('filterLabel')}</span>
          <select
            value={states ? filter : 'all'}
            disabled={!states}
            onChange={(e) => setParam('show', e.target.value, 'all')}
            className={fieldClasses}
          >
            {FILTERS.map((f) => (
              <option key={f} value={f}>
                {t(`filter.${f}`)}
              </option>
            ))}
          </select>
        </label>
        <p className="text-sm text-muted tabular-nums h-10 flex items-center">{t('count', { count: shown.length })}</p>

        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {states && unscheduled.length > 0 && (
            <Button
              variant="ghost"
              onClick={() => setSelected((cur) => new Set([...Array.from(cur), ...unscheduled.map((v) => v.id)]))}
            >
              {t('selectUnscheduled')}
            </Button>
          )}
          {selected.size > 0 && (
            <>
              <Button variant="ghost" onClick={() => setSelected(new Set())}>
                <span className="tabular-nums">{t('clearSelection', { count: selected.size })}</span>
              </Button>
              <Button variant="danger" onClick={() => setPendingDelete(Array.from(selected))}>
                <span className="tabular-nums">{t('deleteSelected', { count: selected.size })}</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState
          compact
          title={t('noMatchTitle')}
          body={t('noMatchBody')}
          action={
            filtered ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery('');
                  router.replace(pathname, { scroll: false });
                }}
              >
                {t('clearFilters')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-4 gap-y-6">
          {shown.map((v, i) => (
            <LibraryTile
              eager={i < 6}
              key={v.id}
              video={v}
              state={stateOf(v.id)}
              selected={selected.has(v.id)}
              onToggle={() => toggle(v.id)}
              onOpen={() => openVideo(v.id)}
            />
          ))}
        </ul>
      )}

      {openIndex >= 0 && (
        <VideoModal
          video={shown[openIndex]}
          position={{ current: openIndex + 1, total: shown.length }}
          onClose={closeVideo}
          onPrev={openIndex > 0 ? () => setOpenId(shown[openIndex - 1].id) : undefined}
          onNext={openIndex < shown.length - 1 ? () => setOpenId(shown[openIndex + 1].id) : undefined}
          onDelete={() => setPendingDelete([shown[openIndex].id])}
        />
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        tone="danger"
        title={t('deleteTitle', { count: pendingDelete?.length ?? 0 })}
        body={
          <div className="flex flex-col gap-2">
            <p>{t('deleteBody')}</p>
            {queued > 0 && <p className="text-warning">{t('deleteBodyQueued', { count: queued })}</p>}
          </div>
        }
        confirmLabel={t('deleteConfirm')}
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </>
  );
}

function LibraryTile({
  video: v,
  state,
  selected,
  onToggle,
  onOpen,
  eager,
}: {
  eager: boolean;
  video: Video;
  state: PubState;
  selected: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const t = useTranslations('videoLibrary');
  const { formatBytes, formatDate, locale } = useFormatters();
  const short = (iso: string) =>
    new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <li className="relative">
      <button
        type="button"
        data-video-card={v.id}
        onClick={onOpen}
        className="group w-full p-2 text-left hover:bg-paper-2 active:bg-paper-3 transition-colors duration-micro ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="relative block aspect-[9/16] bg-paper-3 overflow-hidden">
          {v.thumbnail_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={v.thumbnail_url}
              alt=""
              loading={eager ? 'eager' : 'lazy'}
              fetchPriority={eager ? 'high' : undefined}
              className="absolute inset-0 w-full h-full object-cover"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          )}
          {v.duration_sec != null && (
            <span className="absolute bottom-0 right-0 bg-paper px-1.5 py-0.5 text-xs text-ink tabular-nums">
              {formatDuration(v.duration_sec)}
            </span>
          )}
          <span
            aria-hidden="true"
            className={cn(
              'absolute inset-0 pointer-events-none outline -outline-offset-1',
              selected ? 'outline-2 outline-accent' : 'outline-1 outline-rule-2',
            )}
          />
        </span>
        <span className="block pt-3">
          <span className="block text-sm font-medium text-ink truncate">{v.title}</span>
          <span className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-xs text-muted tabular-nums">
            <span>{formatDate(v.created_at)}</span>
            {v.size_bytes != null && <span>{formatBytes(v.size_bytes)}</span>}
          </span>
          {state.kind !== 'none' && (
            <span className="block mt-2">
              <Badge
                status={state.status}
                platform={state.platform}
                label={state.kind === 'scheduled' && state.status === 'pending' ? t('scheduledOn', { date: short(state.at) }) : undefined}
              />
            </span>
          )}
        </span>
      </button>
      <label className="absolute top-2 left-2 flex items-center justify-center w-9 h-9 bg-paper cursor-pointer">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={t('select', { title: v.title })}
          className="h-4 w-4 accent-accent cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
        />
      </label>
    </li>
  );
}
