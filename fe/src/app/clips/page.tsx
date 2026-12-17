'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import AuthGuard from '@/components/auth/AuthGuard';
import PageHeader from '@/components/ui/PageHeader';
import Button from '@/components/ui/Button';
import { fieldClasses } from '@/components/ui/Input';
import { apiGet, apiPost, createEditJob, getEditorCapabilities, getVideoPreviewUrl, type Video, type EditJob } from '@/lib/api';
import { makeFrame, styles, type FrameStyle } from '@/lib/clip-frame';

import { MAX_TRANSCRIPT_BYTES, transcriptMoments } from '@/lib/clip-transcript';

type Mode = 'auto' | 'manual' | 'transcript' | 'ai';
type Moment = { start: number; end: number; signal: string; title?: string; excerpt?: string };
type Draft = Moment & { headline: string };

function clock(seconds: number) {
  if (!Number.isInteger(seconds) || seconds < 0) return '–:––';
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export default function ClipsPage() {
  return <AuthGuard><Clips /></AuthGuard>;
}

function Clips() {
  const t = useTranslations('clips');
  const [videos, setVideos] = useState<Video[]>();
  const [source, setSource] = useState('');
  const [mediaDuration, setMediaDuration] = useState<number>();
  const [aiAvailable, setAiAvailable] = useState(false);
  const [mode, setMode] = useState<Mode>('auto');
  const [subs, setSubs] = useState<File>();
  const [length, setLength] = useState(30);
  const [moments, setMoments] = useState<Draft[]>([]);
  const [active, setActive] = useState(0);
  const [framing, setFraming] = useState<'fit' | 'fill'>('fit');
  const [style, setStyle] = useState<FrameStyle>('pulse');
  const [custom, setCustom] = useState<File | null>(null);
  const [frame, setFrame] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'search' | 'save'>();
  const [job, setJob] = useState<EditJob>();
  const player = useRef<HTMLVideoElement>(null);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const libraryDuration = videos?.find(v => v.id === source)?.duration_sec;
  const duration = libraryDuration ?? mediaDuration;
  const unsupported = duration != null && (duration > 3600 || duration < 1);
  const timed = mode === 'transcript' || mode === 'ai';
  // A local subtitle file is never reused in AI mode, even after switching back.
  const limit = mode === 'ai' ? 48000 : MAX_TRANSCRIPT_BYTES;
  const selected: Draft | undefined = moments[active] ?? (mode === 'manual' && duration && !unsupported
    ? { start: 0, end: Math.min(length, duration), headline: '', signal: 'manual' } : undefined);
  const start = selected?.start ?? 0;
  const end = selected?.end ?? 0;
  const title = selected?.headline ?? '';
  const valid = !unsupported && Number.isInteger(start) && Number.isInteger(end) &&
    start >= 0 && end <= (duration ?? 3600) && end - start >= 1 && end - start <= 60;
  const rendering = job?.status === 'queued' || job?.status === 'running';

  useEffect(() => {
    apiGet<Video[]>('/videos').then(items => {
      setVideos(items);
      setSource(items[0]?.id ?? '');
    }).catch(err => setError(err.message));
    getEditorCapabilities().then(c => setAiAvailable(c.clip_ai)).catch(() => setAiAvailable(false));
  }, []);

  useEffect(() => {
    let current = true;
    setFrame('');
    makeFrame(style, custom, title, Number.isFinite(start) ? start : 0).then(image => {
      if (current) setFrame(image);
    }).catch(() => { if (current) setError(t('invalid')); });
    return () => { current = false; };
  }, [style, custom, title, start, t]);

  useEffect(() => {
    if (!job || !rendering) return;
    const timer = setTimeout(() => {
      apiGet<EditJob>('/editor/jobs/' + job.id).then(setJob).catch(err => {
        setError(err.message);
        setJob(undefined);
      });
    }, 3000);
    return () => clearTimeout(timer);
  }, [job, rendering]);

  function seek(second: number) {
    player.current?.pause();
    if (!Number.isFinite(second) || second < 0 || second > (duration ?? 3600)) return;
    if (player.current) player.current.currentTime = second;
    setCursor(second);
  }

  function resetResults() {
    seek(0);
    setMoments([]);
    setActive(0);
    setError('');
  }

  function edit(changes: Partial<Pick<Draft, 'start' | 'end' | 'headline'>>) {
    if (!selected) return;
    const next = [...moments];
    next[active] = { ...selected, ...changes };
    setMoments(next);
  }

  function mark(key: 'start' | 'end') {
    if (!duration) return;
    if (key === 'start') {
      // If the playhead is outside the current range, move the other edge too.
      const nextEnd = end > cursor && end <= cursor + 60 && end <= duration ? end : Math.min(duration, cursor + length);
      edit({ start: cursor, end: nextEnd });
    } else {
      const nextStart = start < cursor && start >= cursor - 60 && start >= 0 ? start : Math.max(0, cursor - length);
      edit({ start: nextStart, end: cursor });
    }
  }

  async function search() {
    setBusy('search');
    setError('');
    try {
      let items: Moment[];
      if (mode === 'transcript') {
        if (!subs || subs.size > limit || !duration || unsupported) throw Error(t('invalidTranscript'));
        items = transcriptMoments(await subs.text(), length, duration);
        if (!items.length) throw Error(t('invalidTranscript'));
      } else {
        if (mode === 'ai' && (!subs || subs.size > limit)) throw Error(t('invalidAI'));
        const subtitles = mode === 'ai' ? await subs?.text() : undefined;
        if (mode === 'ai' && !subtitles?.includes('-->')) throw Error(t('invalidAI'));
        items = await apiPost<Moment[]>('/editor/clips', { video_id: source, length, subtitles });
      }
      // Local excerpts are hints only. Don't send them as metadata or burn them into the frame.
      setMoments(items.map(m => ({ ...m, headline: mode === 'ai' ? m.title ?? '' : '' })));
      setActive(0);
      seek(items[0]?.start ?? 0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  async function save() {
    if (!valid || !frame || busy || rendering) return;
    setBusy('save');
    setError('');
    try {
      setJob(await createEditJob(source, { trim: { start, end }, clip_frame: frame.split(',')[1], framing },
        title.trim() || ('Clip ' + clock(start) + ' – ' + clock(end))));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="max-w-container mx-auto px-5 sm:px-8 py-8">
      <PageHeader title={t('title')} description={t('intro')}
        actions={<Button variant="secondary" href="/upload">{t('upload')}</Button>} />
      {error && <p role="alert" className="text-error mb-4 sticky top-20 z-10 bg-paper p-2">{error}</p>}
      {videos?.length === 0 && <p>{t('empty')}</p>}
      {source && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,38%)] items-start">
          <div className="space-y-5 min-w-0 text-sm">
            <fieldset disabled={!!busy} className="lt-card min-w-0 space-y-4 p-4 sm:p-5">
              <label className="block font-semibold">{t('source')}
                <select className={fieldClasses + ' mt-2'} value={source} onChange={e => {
                  resetResults();
                  setMediaDuration(undefined);
                  setSource(e.target.value);
                  setSubs(undefined);
                  setPlaying(false);
                }}>
                  {videos?.map(v => <option key={v.id} value={v.id}>{v.title}{v.duration_sec != null && ' · ' + clock(v.duration_sec)}</option>)}
                </select>
              </label>
              {unsupported && <p role="alert" className="text-error">{t('sourceLimit')}</p>}
              <fieldset className="min-w-0">
                <legend className="mb-2 font-semibold">{t('method')}</legend>
                <div className="flex flex-wrap gap-2">
                  {(['auto', 'manual', 'transcript', 'ai'] as const).map(name => (
                    (name !== 'ai' || aiAvailable) && <button key={name} aria-pressed={mode === name}
                      onClick={() => {
                        if (mode === name) return;
                        resetResults();
                        setSubs(undefined);
                        setMode(name);
                      }} className="lt-chip">{t(name)}</button>
                  ))}
                </div>
              </fieldset>
              {timed ? (
                <div className="space-y-2">
                  <label className="block text-muted">{t(mode === 'ai' ? 'notice' : 'localNotice')}
                    <input key={source + mode} type="file" accept=".srt,.vtt" className="block mt-2 max-w-full text-ink"
                      onChange={e => {
                        resetResults();
                        setSubs(e.target.files?.[0]);
                      }} />
                  </label>
                  {!aiAvailable && <p className="text-xs text-muted">{t('paid')}</p>}
                  {mode === 'ai' && !libraryDuration && <p role="alert" className="text-error">{t('needsDuration')}</p>}
                </div>
              ) : <p className="text-muted">{t(mode === 'manual' ? 'manualHint' : 'local')}</p>}
              {mode !== 'manual' && (
                <>
                  <fieldset>
                    <legend className="mb-2 font-semibold">{t(mode === 'transcript' ? 'maxLength' : 'length')}</legend>
                    <div className="grid grid-cols-3 gap-2">
                      {[15, 30, 60].map(n => (
                        <button key={n} aria-pressed={length === n} className="lt-chip"
                          onClick={() => { if (length !== n) { setLength(n); resetResults(); } }}>
                          {t('seconds', { n })}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  <Button variant={selected ? 'secondary' : 'primary'} onClick={search}
                    disabled={unsupported || (timed && (!subs || !duration)) || (mode === 'ai' && !libraryDuration)}
                    loading={busy === 'search'}>
                    {t(busy === 'search' ? 'searching' : mode === 'ai' ? 'analyzeAI' : 'analyze')}
                  </Button>
                </>
              )}
              {mode === 'manual' && !duration && !unsupported && <p role="status">{t('needsDuration')}</p>}
            </fieldset>
            {selected && (
              <fieldset className="lt-card min-w-0 space-y-4 p-4 sm:p-5" disabled={!!busy}>
                {mode !== 'manual' && (
                  <div className="divide-y divide-rule">
                    {moments.map((m, i) => (
                      <button key={i} onClick={() => { seek(m.start); setActive(i); }} aria-pressed={i === active}
                        className="w-full flex items-center justify-between flex-wrap gap-2 px-3 py-3 text-left aria-pressed:bg-paper-3 aria-pressed:text-accent">
                        <span className="font-mono">{clock(m.start)} – {clock(m.end)}</span>
                        <span className="break-all">{m.title || t(m.signal)}</span>
                      </button>
                    ))}
                  </div>
                )}
                {selected.excerpt && <p className="text-muted [overflow-wrap:anywhere]">{selected.excerpt}</p>}
                <div className="grid grid-cols-2 gap-3">
                  {(['start', 'end'] as const).map(key => (
                    <label key={key} className="font-semibold">{t(key)}
                      <input type="number" min={key === 'start' ? 0 : 1} max={(duration ?? 3600) - (key === 'start' ? 1 : 0)}
                        step={1} className={fieldClasses + ' mt-1'} value={Number.isFinite(selected[key]) ? selected[key] : ''}
                        onChange={e => {
                          const value = e.target.valueAsNumber;
                          seek(value);
                          edit({ [key]: value });
                        }} />
                    </label>
                  ))}
                </div>
                {!valid && <p role="alert" className="text-error">{t('range')}</p>}
                <label className="block font-semibold">{t('hook')}
                  <input className={fieldClasses + ' mt-1'} value={title} maxLength={32} onChange={e => edit({ headline: e.target.value })} />
                </label>
                <fieldset>
                  <legend className="mb-2 font-semibold">{t('background')}</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {styles.map(name => <button key={name} aria-pressed={!custom && name === style}
                      className="lt-chip capitalize"
                      onClick={() => { setCustom(null); setStyle(name); setError(''); }}>{name}</button>)}
                  </div>
                  <label className="block mt-3">{t('custom')}
                    <input type="file" accept=".svg,image/svg+xml" className="block mt-2 max-w-full"
                      onChange={e => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        e.target.value = '';
                        if (file.type !== 'image/svg+xml' || file.size > 1000000) return setError(t('invalid'));
                        setError('');
                        setCustom(file);
                      }} />
                  </label>
                </fieldset>
              </fieldset>
            )}
          </div>
          <div className="min-w-0 space-y-4 lg:sticky lg:top-24">
            <div className="relative mx-auto aspect-[9/16] max-w-[min(330px,28dvh)] bg-paper-2 bg-cover rounded-card overflow-hidden"
              style={{ backgroundImage: frame ? 'url(' + frame + ')' : undefined }}>
              <video key={source} onLoadedMetadata={e => {
                const video = e.currentTarget;
                if (Number.isFinite(video.duration)) setMediaDuration(Math.floor(video.duration));
                if (selected && valid) video.currentTime = start;
              }} ref={player} playsInline preload="metadata" src={getVideoPreviewUrl(source)}
                className={'absolute top-[15.625%] h-[68.75%] w-full object-center ' + (framing === 'fill' ? 'object-cover' : 'object-contain')}
                onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                onTimeUpdate={e => {
                  const video = e.currentTarget;
                  if (!video.paused && selected && video.currentTime >= end) {
                    video.pause();
                    video.currentTime = end;
                  }
                  setCursor(Math.floor(video.currentTime));
                }} />
            </div>
            {selected ? (
              <>
                <fieldset disabled={!!busy} className="min-w-0 text-sm space-y-2">
                  {duration && !unsupported && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 font-mono">
                        <span>{clock(cursor)} / {clock(duration)}</span>
                        {valid && <span className="text-accent">{clock(start)} – {clock(end)}</span>}
                      </div>
                      <input type="range" min={0} max={duration} value={cursor} step={1}
                        aria-label={t('playhead')} aria-valuetext={clock(cursor)} className="w-full h-7 accent-accent cursor-pointer"
                        onChange={e => seek(e.target.valueAsNumber)} />
                      <div className="grid grid-cols-2 gap-2">
                        <Button variant="secondary" size="sm" disabled={playing || cursor >= duration} onClick={() => mark('start')}>{t('markStart')}</Button>
                        <Button variant="secondary" size="sm" disabled={playing || cursor <= 0} onClick={() => mark('end')}>{t('markEnd')}</Button>
                      </div>
                    </div>
                  )}
                  <fieldset className="min-w-0 pt-1">
                    <legend className="sr-only">{t('framing')}</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {(['fit', 'fill'] as const).map(name => (
                        <button key={name} aria-pressed={framing === name} className="lt-chip"
                          onClick={() => setFraming(name)}>{t(name)}</button>
                      ))}
                    </div>
                    <p className="text-xs text-muted text-center mt-2">{t(framing === 'fill' ? 'fillHint' : 'fitHint')}</p>
                  </fieldset>
                </fieldset>
                <div className="flex gap-2 flex-wrap justify-center">
                  <Button variant="secondary" disabled={!valid} onClick={() => {
                    const video = player.current;
                    if (!video) return;
                    if (playing) return video.pause();
                    video.currentTime = start;
                    video.play().catch(err => setError(err.message));
                  }}>{t(playing ? 'pause' : 'preview')}</Button>
                  <Button onClick={save} disabled={!valid || !frame || !!busy || rendering} loading={busy === 'save'}>{t('save')}</Button>
                </div>
              </>
            ) : <p className="text-sm text-center text-muted">{t('previewHint')}</p>}
            {job && <div role="status" className="bg-paper-2 p-4 text-sm space-y-2">
              {rendering && <p>{t('queued')} {job.progress}%</p>}
              {job.error && <p className="text-error">{job.error}</p>}
              {job.output_video_id && <div className="flex items-center flex-wrap gap-2">
                {t('done')} <Button size="sm" href={'/schedule?video=' + job.output_video_id}>{t('schedule')}</Button>
              </div>}
              <Button variant="secondary" size="sm" href="/editor">{t('jobs')}</Button>
            </div>}
          </div>
        </div>
      )}
    </div>
  );
}
