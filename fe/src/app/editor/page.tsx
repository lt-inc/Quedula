'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AuthGuard from '@/components/auth/AuthGuard';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import Input from '@/components/ui/Input';
import Spinner from '@/components/ui/Spinner';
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

const TABS: { id: Tab; label: string }[] = [
  { id: 'prompt', label: 'AI Prompt' },
  { id: 'color', label: 'Color' },
  { id: 'cut', label: 'Cut & Reframe' },
  { id: 'audio', label: 'Audio & Fade' },
  { id: 'ai', label: 'AI (GPU)' },
];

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
      <EditorWorkspace />
    </AuthGuard>
  );
}

function EditorWorkspace() {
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
  const [tab, setTab] = useState<Tab>('color');
  const [title, setTitle] = useState('');

  const [jobs, setJobs] = useState<EditJob[]>([]);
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

  // Library + capabilities.
  useEffect(() => {
    apiGet<Video[]>('/videos')
      .then((data) => {
        setVideos(data);
        if (data.length) setVideoId((cur) => cur || data[0].id);
      })
      .catch((e) => setVideosError((e as Error).message))
      .finally(() => setVideosLoading(false));
  }, []);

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
  }

  const problems = specProblems(spec, caps);
  const empty = isEmptySpec(spec);
  const ops = describeSpec(spec);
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
      setJobsError((e as Error).message);
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
      <div className="mb-8">
        <h1 className="text-xl font-semibold text-text-light">Video Editor</h1>
        <p className="text-sm text-text-helper mt-0.5">
          Describe the edit or tune it by hand. The result is a new video in your library.
        </p>
      </div>

      {videosLoading ? (
        <div className="flex items-center justify-center py-20">
          <Spinner size={24} color="#656a76" />
        </div>
      ) : videosError ? (
        <p className="text-sm text-[#f87171]">{videosError}</p>
      ) : videos.length === 0 ? (
        <Card padding="lg">
          <p className="text-sm text-text-helper">
            Your library is empty.{' '}
            <a href="/upload" className="text-link-blue hover:underline">
              Upload a video
            </a>{' '}
            to start editing.
          </p>
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            {/* Left: source + preview */}
            <Card padding="lg" className="flex flex-col gap-5 min-w-0">
              <Select
                label="Source video"
                value={videoId}
                onChange={selectVideo}
                options={videos.map((v) => ({
                  value: v.id,
                  label: v.duration_sec ? `${v.title} (${formatDuration(v.duration_sec)})` : v.title,
                }))}
              />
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
                <p className="text-xs text-[#f87171]">
                  Could not load editor capabilities: {capsError}
                </p>
              )}
            </Card>

            {/* Right: tools */}
            <Card padding="none" className="min-w-0 self-start">
              <div className="flex gap-1 p-2 border-b border-border-subtle overflow-x-auto">
                {TABS.map((t) => {
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={cn(
                        'relative px-3 py-1.5 rounded-standard text-sm whitespace-nowrap transition-colors duration-150',
                        active
                          ? 'text-text-light bg-[rgba(178,182,189,0.1)]'
                          : 'text-text-helper hover:text-text-secondary hover:bg-[rgba(178,182,189,0.06)]',
                      )}
                    >
                      {t.label}
                      {tabChanged(t.id, spec) && (
                        <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-action-blue" />
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="p-5">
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

          {/* Render */}
          <Card padding="lg">
            <div className="flex flex-col gap-4">
              <div className="flex flex-col sm:flex-row sm:items-end gap-4">
                <div className="flex-1 min-w-0">
                  <Input
                    label="Result title"
                    placeholder={video ? `${video.title} (edited)` : ''}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <Button onClick={render} loading={submitting} disabled={!canRender}>
                  Render
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {ops.length === 0 ? (
                  <span className="text-xs text-text-helper">
                    Nothing selected yet: change something on the tabs above to enable Render.
                  </span>
                ) : (
                  ops.map((o) => (
                    <span
                      key={o}
                      className="text-xs px-2 py-0.5 rounded-subtle bg-[rgba(16,96,255,0.1)] text-[#5b8fff]"
                    >
                      {o}
                    </span>
                  ))
                )}
                {ops.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSpecRaw({})}
                    className="text-xs text-text-helper hover:text-text-secondary ml-1"
                  >
                    Clear all
                  </button>
                )}
              </div>
              {problems.map((p) => (
                <p key={p} className="text-xs text-[#fbbf24]">
                  {p}
                </p>
              ))}
              {submitError && <p className="text-xs text-[#f87171]">{submitError}</p>}
            </div>
          </Card>

          <JobsPanel jobs={jobs} error={jobsError} onDelete={removeJob} />
        </div>
      )}
    </div>
  );
}
