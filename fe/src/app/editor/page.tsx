'use client';

import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import AuthGuard from '@/components/auth/AuthGuard';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import AiPanel from '@/components/editor/AiPanel';
import AudioPanel from '@/components/editor/AudioPanel';
import ColorPanel from '@/components/editor/ColorPanel';
import CutPanel from '@/components/editor/CutPanel';
import JobsPanel from '@/components/editor/JobsPanel';
import PromptPanel from '@/components/editor/PromptPanel';
import VideoStage from '@/components/editor/VideoStage';
import { Select } from '@/components/editor/Slider';
import {
  apiGet,
  createEditJob,
  deleteEditJob,
  getEditorCapabilities,
  listEditJobs,
  listLooks,
  removeLook,
  type EditJob,
  type EditSpec,
  type EditorCapabilities,
  type Look,
  type Video,
} from '@/lib/api';
import { applyLook } from '@/components/editor/Looks';
import {
  cleanSpec,
  describeSpec,
  isEmptySpec,
  jobIsActive,
  specProblems,
  videoBackground,
} from '@/lib/editor';
import { cn, formatDuration } from '@/lib/utils';

type Tab = 'prompt' | 'color' | 'cut' | 'audio' | 'ai';

const TABS: Tab[] = ['prompt', 'color', 'cut', 'audio', 'ai'];

function tabChanged(tab: Tab, spec: EditSpec): boolean {
  switch (tab) {
    case 'color':
      return !!spec.color;
    case 'cut':
      return !!(spec.trim || spec.cut_silence || spec.speed || spec.reframe || spec.denoise);
    case 'audio':
      return !!(spec.audio || spec.fade);
    case 'ai':
      return !!spec.ai;
    default:
      return false;
  }
}

export default function EditorPage() {
  return (
    <AuthGuard>
      <Suspense fallback={null}>
        <EditorWorkspace />
      </Suspense>
    </AuthGuard>
  );
}

function EditorWorkspace() {
  const t = useTranslations('editor');
  const tp = useTranslations('editor.page');
  const tj = useTranslations('editor.jobs');
  const tu = useTranslations('ui');
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Read once on load: later URL updates come from picking a video here and must not reload the library.
  const wantedVideo = useRef(searchParams.get('video'));
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [videos, setVideos] = useState<Video[]>([]);
  const [videosLoading, setVideosLoading] = useState(true);
  const [videosError, setVideosError] = useState('');
  const [videoId, setVideoId] = useState('');
  const [mediaDuration, setMediaDuration] = useState<number | null>(null);

  const [caps, setCaps] = useState<EditorCapabilities | null>(null);
  const [looks, setLooks] = useState<Look[]>([]);
  const [capsError, setCapsError] = useState('');

  const [spec, setSpecRaw] = useState<EditSpec>({});
  // The first tab leads; if the planner is off (capabilities), the first tab that works does.
  const [tab, setTabRaw] = useState<Tab>(TABS[0]);
  const tabPicked = useRef(false);
  const setTab = useCallback((next: Tab) => {
    tabPicked.current = true;
    setTabRaw(next);
  }, []);
  const [title, setTitle] = useState('');

  const [jobs, setJobs] = useState<EditJob[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const setSpec = useCallback((next: EditSpec) => setSpecRaw(cleanSpec(next)), []);

  const video = useMemo(() => videos.find((v) => v.id === videoId) ?? null, [videos, videoId]);

  // Video background: positioned by dragging it over the main player.
  const [editBg, setEditBg] = useState(false);
  const bg = videoBackground(spec);
  useEffect(() => {
    if (!bg) setEditBg(false);
  }, [bg]);
  const setBgPos = useCallback((p: { x: number; y: number; zoom: number }) => {
    setSpecRaw((prev) => {
      const cur = prev.ai?.remove_bg?.background;
      if (!cur || cur.kind !== 'video') return prev;
      return cleanSpec({
        ...prev,
        ai: { ...prev.ai, remove_bg: { background: { ...cur, x: p.x, y: p.y, zoom: p.zoom } } },
      });
    });
  }, []);
  const duration = mediaDuration ?? video?.duration_sec ?? 0;

  // Library + capabilities. ?video=<id> preselects that video (the library links here).
  const loadVideos = useCallback(() => {
    setVideosLoading(true);
    setVideosError('');
    apiGet<Video[]>('/videos')
      .then((data) => {
        setVideos(data);
        if (data.length) {
          setVideoId(
            (cur) => {
              const want = wantedVideo.current;
              return cur || (want && data.some((v) => v.id === want) ? want : data[0].id);
            },
          );
        }
      })
      .catch((e) => setVideosError((e as Error).message))
      .finally(() => setVideosLoading(false));
  }, []);
  useEffect(() => {
    loadVideos();
  }, [loadVideos]);

  useEffect(() => {
    listLooks()
      .then(setLooks)
      .catch(() => setLooks([]));
  }, []);

  const refreshCaps = useCallback(() => {
    getEditorCapabilities()
      .then((c) => {
        setCaps(c);
        setCapsError('');
      })
      .catch((e) => setCapsError((e as Error).message));
  }, []);
  useEffect(() => {
    refreshCaps();
    // gpu_online is a heartbeat: re-check now and then.
    const t = setInterval(refreshCaps, 30000);
    return () => clearInterval(t);
  }, [refreshCaps]);

  // Prompt needs the planner: when the server has none, open on the first tab that works.
  const plannerOff = caps ? !caps.planner_enabled : false;
  useEffect(() => {
    if (plannerOff && !tabPicked.current) setTabRaw((cur) => (cur === 'prompt' ? 'color' : cur));
  }, [plannerOff]);

  // Jobs: load once, then poll every 2s while something is queued/running.
  const refreshJobs = useCallback(async () => {
    try {
      const list = await listEditJobs();
      setJobs(list);
      setJobsError('');
      return list;
    } catch (e) {
      setJobsError((e as Error).message);
      return null;
    } finally {
      setJobsLoading(false);
    }
  }, []);

  const hasActive = jobs.some(jobIsActive);
  useEffect(() => {
    refreshJobs();
  }, [refreshJobs]);
  useEffect(() => {
    if (!hasActive) return;
    const t = setInterval(refreshJobs, 2000);
    return () => clearInterval(t);
  }, [hasActive, refreshJobs]);

  // When a job finishes the library has a new video: reload it so it can be picked.
  const doneIds = jobs.filter((j) => j.status === 'done').map((j) => j.id).join(',');
  const seenDone = useRef<string | null>(null);
  useEffect(() => {
    if (seenDone.current !== null && seenDone.current !== doneIds) {
      apiGet<Video[]>('/videos').then(setVideos).catch(() => undefined);
    }
    seenDone.current = doneIds;
  }, [doneIds]);

  function selectVideo(id: string) {
    setVideoId(id);
    setMediaDuration(null);
    // Trim points belong to a specific clip.
    setSpecRaw((s) => {
      const { trim: _drop, ...rest } = s;
      void _drop;
      return rest;
    });
    // The chosen video lives in the URL, so a reload or a shared link opens it again.
    router.replace(`/editor?video=${encodeURIComponent(id)}`, { scroll: false });
  }

  const problems = specProblems(spec, caps, t);
  const empty = isEmptySpec(spec);
  const ops = describeSpec(spec, t);
  const canRender = !!video && !empty && problems.length === 0 && !submitting;

  async function render() {
    if (!video || !canRender) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      await createEditJob(video.id, cleanSpec(spec), title.trim());
      setTitle('');
      await refreshJobs();
    } catch (e) {
      setSubmitError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function removeJob(id: string) {
    try {
      await deleteEditJob(id);
      setJobs((js) => js.filter((j) => j.id !== id));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  async function retryJob(job: EditJob) {
    try {
      // History excludes rasterized clip backgrounds.
      const original = await apiGet<EditJob>('/editor/jobs/' + job.id);
      await createEditJob(original.video_id, original.spec, original.title);
      toast(tj('retried'));
      await refreshJobs();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  // Tabs: a standard tablist, arrows move between tabs, Home/End jump to the ends.
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.indexOf(tab);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    setTab(TABS[next]);
    tabRefs.current[TABS[next]]?.focus();
  }

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-8">
      <PageHeader title={tp('title')} description={tp('subtitle')} />

      {videosLoading ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]" aria-busy="true">
          <div className="flex flex-col gap-4">
            <Skeleton className="h-10 w-full max-w-md" />
            <Skeleton className="h-[min(62vh,560px)] w-full" />
          </div>
          <Skeleton className="h-96 w-full" />
        </div>
      ) : videosError ? (
        <div className="flex flex-col items-start gap-3 py-12" role="alert">
          <p className="text-sm text-error">{tp('loadError', { error: videosError })}</p>
          <Button variant="secondary" onClick={loadVideos}>
            {tu('retry')}
          </Button>
        </div>
      ) : videos.length === 0 ? (
        <EmptyState
          title={tp('emptyTitle')}
          body={tp('emptyBody')}
          action={
            <Button variant="secondary" href="/upload">
              {tp('upload')}
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start">
            {/* The stage: the picture leads, on the page ground with a 1px inset rule. */}
            <section className="flex flex-col gap-4 min-w-0" aria-label={tp('sourceVideo')}>
              <div className="max-w-md">
                <Select
                  label={tp('sourceVideo')}
                  value={videoId}
                  onChange={selectVideo}
                  options={videos.map((v) => ({
                    value: v.id,
                    label: v.duration_sec ? `${v.title} (${formatDuration(v.duration_sec)})` : v.title,
                  }))}
                />
              </div>
              {video && (
                <VideoStage
                  video={video}
                  spec={spec}
                  videoRef={videoRef}
                  bg={bg}
                  editBg={editBg}
                  onEditBg={setEditBg}
                  onBgChange={setBgPos}
                  onMetadata={(d) => setMediaDuration(Number.isFinite(d) ? Math.round(d * 10) / 10 : null)}
                />
              )}
              {capsError && (
                <div className="flex flex-wrap items-center gap-3" role="alert">
                  <p className="text-xs text-error">{tp('capsError', { error: capsError })}</p>
                  <Button size="sm" variant="secondary" onClick={refreshCaps}>
                    {tu('retry')}
                  </Button>
                </div>
              )}
            </section>

            {/* The tools: a tablist beside the stage on wide screens, below it otherwise. */}
            <Card padding="none" className="min-w-0">
              <div
                role="tablist"
                aria-label={tp('toolsLabel')}
                onKeyDown={onTabKey}
                className="flex flex-wrap border-b border-rule"
              >
                {TABS.map((id) => {
                  const active = tab === id;
                  const changed = tabChanged(id, spec);
                  return (
                    <button
                      key={id}
                      ref={(el) => {
                        tabRefs.current[id] = el;
                      }}
                      id={`editor-tab-${id}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-controls="editor-tabpanel"
                      tabIndex={active ? 0 : -1}
                      onClick={() => setTab(id)}
                      className={cn(
                        'h-10 shrink-0 px-3 -mb-px text-sm whitespace-nowrap border-b-2 transition-colors duration-micro',
                        'focus-visible:outline-focus focus-visible:-outline-offset-2 active:bg-paper-3',
                        active
                          ? 'border-accent text-ink'
                          : changed
                            ? 'border-muted text-ink-2 hover:text-ink hover:bg-paper-3'
                            : 'border-transparent text-muted hover:text-ink hover:bg-paper-3',
                      )}
                    >
                      {tp(`tabs.${id}`)}
                      {changed && <span className="sr-only">{', ' + tp('tabChanged')}</span>}
                    </button>
                  );
                })}
              </div>
              <div id="editor-tabpanel" role="tabpanel" aria-labelledby={`editor-tab-${tab}`} className="p-5">
                {tab === 'prompt' && (
                  <PromptPanel
                    spec={spec}
                    videoId={videoId || undefined}
                    onLookSaved={(l) => setLooks((prev) => [l, ...prev])}
                    enabled={!!caps?.planner_enabled}
                    onApply={(s) => {
                      setSpec(s);
                      setTab(s.color ? 'color' : tab);
                    }}
                  />
                )}
                {tab === 'color' && (
                  <ColorPanel
                    spec={spec}
                    caps={caps}
                    looks={looks}
                    onApplyLook={(l) => setSpec(applyLook(spec, l))}
                    onLookSaved={(l) => setLooks((prev) => [l, ...prev])}
                    onRemoveLook={(l) => {
                      setLooks((prev) => prev.filter((x) => x.id !== l.id));
                      removeLook(l.id).catch(() => listLooks().then(setLooks, () => undefined));
                    }}
                    onChange={setSpec}
                  />
                )}
                {tab === 'cut' && (
                  <CutPanel
                    spec={spec}
                    duration={duration}
                    getPlayhead={() => videoRef.current?.currentTime ?? 0}
                    onChange={setSpec}
                  />
                )}
                {tab === 'audio' && <AudioPanel spec={spec} onChange={setSpec} />}
                {tab === 'ai' && (
                  <AiPanel
                    spec={spec}
                    gpuOnline={caps ? caps.gpu_online : null}
                    gpuCaps={caps ? caps.gpu_caps : null}
                    videos={videos}
                    sourceVideoId={videoId}
                    editingBg={editBg}
                    onEditBg={setEditBg}
                    onChange={setSpec}
                  />
                )}
              </div>
            </Card>
          </div>

          {/* Render: the one primary action of the screen. */}
          <Card padding="lg" as="section">
            <div className="flex flex-col gap-4">
              <div className="flex flex-col sm:flex-row sm:items-end gap-4">
                <div className="flex-1 min-w-0">
                  <Input
                    label={tp('resultTitle')}
                    placeholder={video ? tp('resultPlaceholder', { title: video.title }) : ''}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <Button onClick={render} loading={submitting} disabled={!canRender}>
                  {tp('render')}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {ops.length === 0 ? (
                  <span className="text-xs text-muted">{tp('nothingSelected')}</span>
                ) : (
                  ops.map((o) => (
                    <span key={o} className="text-xs px-2 py-0.5 bg-paper-3 text-ink-2">
                      {o}
                    </span>
                  ))
                )}
                {ops.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setSpecRaw({})} className="ml-1">
                    {tp('clearAll')}
                  </Button>
                )}
              </div>
              {problems.map((p) => (
                <p key={p} className="text-xs text-warning">
                  {p}
                </p>
              ))}
              {submitError && (
                <p className="text-xs text-error" role="alert">
                  {submitError}
                </p>
              )}
            </div>
          </Card>

          <JobsPanel
            jobs={jobs}
            loading={jobsLoading}
            error={jobsError}
            onReload={() => void refreshJobs()}
            onDelete={removeJob}
            onRetry={retryJob}
          />
        </div>
      )}
    </div>
  );
}
