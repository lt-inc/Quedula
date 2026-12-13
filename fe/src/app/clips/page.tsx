'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import AuthGuard from '@/components/auth/AuthGuard';
import PageHeader from '@/components/ui/PageHeader';
import Button from '@/components/ui/Button';
import { fieldClasses } from '@/components/ui/Input';
import { apiGet, apiPost, createEditJob, getEditorCapabilities, getVideoPreviewUrl, type Video, type EditJob } from '@/lib/api';
import { makeFrame, styles, type FrameStyle } from '@/lib/clip-frame';

type Moment = { start: number; end: number; signal: string; title?: string };

function clock(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export default function ClipsPage() {
  return <AuthGuard><Clips /></AuthGuard>;
}

function Clips() {
  const t = useTranslations('clips');
  const [videos, setVideos] = useState<Video[]>();
  const [source, setSource] = useState('');
  const [aiAvailable, setAiAvailable] = useState(false);
  const [ai, setAi] = useState(false);
  const [subs, setSubs] = useState<File>();
  const [length, setLength] = useState(30);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [selected, setSelected] = useState<Moment>();
  const [title, setTitle] = useState('');
  const [style, setStyle] = useState<FrameStyle>('pulse');
  const [custom, setCustom] = useState<File | null>(null);
  const [frame, setFrame] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'search' | 'save'>();
  const [job, setJob] = useState<EditJob>();
  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const duration = videos?.find(v => v.id === source)?.duration_sec;
  const start = selected?.start ?? 0;
  const end = selected?.end ?? 0;
  const valid = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= (duration ?? 3600) && end - start >= 1 && end - start <= 60;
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
    makeFrame(style, custom, title, start).then(image => {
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

  function choose(moment?: Moment) {
    player.current?.pause();
    if (player.current) player.current.currentTime = moment?.start ?? 0;
    setSelected(moment);
    setTitle(moment?.title ?? '');
  }

  async function search() {
    setBusy('search');
    setError('');
    try {
      if (ai && subs && subs.size > 48000) throw Error(t('invalid'));
      const subtitles = ai ? await subs?.text() : undefined;
      if (ai && (!subtitles || !subtitles.includes('-->'))) throw Error(t('invalid'));
      const items = await apiPost<Moment[]>('/editor/clips', { video_id: source, length, subtitles });
      setMoments(items);
      choose(items[0]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  async function save() {
    setBusy('save');
    setError('');
    try {
      setJob(await createEditJob(source, { trim: { start, end }, clip_frame: frame.split(',')[1] },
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
      {error && <p role="alert" className="text-error mb-4 sticky top-2 z-10 bg-paper p-2">{error}</p>}
      {videos?.length === 0 && <p>{t('empty')}</p>}
      {source && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(270px,36%)] items-start">
          <div className="space-y-6 min-w-0 text-sm">
            <fieldset disabled={!!busy} className="min-w-0 space-y-4">
              <label className="block">{t('source')}
                <select className={fieldClasses + ' mt-2'} value={source} onChange={e => {
                  setSource(e.target.value);
                  setMoments([]);
                  choose();
                  setSubs(undefined);
                  setError('');
                }}>
                  {videos?.map(v => <option key={v.id} value={v.id}>{v.title} · {clock(v.duration_sec ?? 0)}</option>)}
                </select>
              </label>
              <fieldset>
                <legend className="mb-2">{t('length')}</legend>
                <div className="grid grid-cols-3 gap-2">
                  {[15, 30, 60].map(n => (
                    <button key={n} aria-pressed={length === n} onClick={() => { setLength(n); setMoments([]); choose(); }}
                      className="py-2 border border-rule-2 aria-pressed:border-accent aria-pressed:bg-paper-3">{t('seconds', { n })}</button>
                  ))}
                </div>
              </fieldset>
              <p className="text-muted">{t('local')}</p>
              {aiAvailable ? (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={ai} onChange={e => { setAi(e.target.checked); setMoments([]); choose(); }} />{t('ai')}
                </label>
              ) : <p className="text-muted">{t('paid')}</p>}
              {ai && (
                <label className="block">{t('notice')}
                  <input key={source} type="file" accept=".srt,.vtt" className="block mt-2 max-w-full"
                    onChange={e => setSubs(e.target.files?.[0])} />
                </label>
              )}
              <Button variant={selected ? 'secondary' : 'primary'} onClick={search}
                disabled={ai && !subs} loading={busy === 'search'}>
                {t(busy === 'search' ? 'searching' : ai ? 'analyzeAI' : 'analyze')}
              </Button>
            </fieldset>
            {selected && (
              <fieldset className="min-w-0 space-y-4" disabled={!!busy}>
                <div className="divide-y divide-rule border-y border-rule">
                  {moments.map(m => (
                    <button key={m.start} onClick={() => choose(m)} aria-pressed={start === m.start && end === m.end}
                      className="w-full flex items-center justify-between flex-wrap gap-2 px-3 py-3 aria-pressed:bg-paper-3 aria-pressed:text-accent">
                      <span className="font-mono">{clock(m.start)} – {clock(m.end)}</span>
                      <span>{m.title || t(m.signal)}</span>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {(['start', 'end'] as const).map(key => (
                    <label key={key}>{t(key)}
                      <input type="number" min={0} step={1} className={fieldClasses + ' mt-1'} value={selected[key]}
                        onChange={e => {
                          player.current?.pause();
                          const value = Number(e.target.value);
                          if (player.current && key === 'start') player.current.currentTime = Math.max(0, value);
                          setSelected({ ...selected, [key]: value });
                        }} />
                    </label>
                  ))}
                </div>
                {!valid && <p role="alert" className="text-error">{t('range')}</p>}
                <label className="block">{t('hook')}
                  <input className={fieldClasses + ' mt-1'} value={title} maxLength={32} onChange={e => setTitle(e.target.value)} />
                </label>
                <fieldset>
                  <legend className="mb-2">{t('background')}</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {styles.map(name => <button key={name} aria-pressed={!custom && name === style}
                      className="border border-rule-2 capitalize py-2 aria-pressed:border-accent aria-pressed:bg-paper-3"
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
          <div className="min-w-0 space-y-4 lg:sticky lg:top-5">
            <div className="relative mx-auto aspect-[9/16] max-w-[330px] bg-paper-2 bg-cover"
              style={{ backgroundImage: frame ? 'url(' + frame + ')' : undefined }}>
              <video key={source} onLoadedMetadata={e => { if (selected) e.currentTarget.currentTime = start; }} ref={player} playsInline preload="metadata" src={getVideoPreviewUrl(source)}
                className="absolute top-[15.625%] h-[68.75%] w-full object-contain"
                onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                onTimeUpdate={e => { if (selected && e.currentTarget.currentTime >= end) e.currentTarget.pause(); }} />
            </div>
            {selected ? (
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
