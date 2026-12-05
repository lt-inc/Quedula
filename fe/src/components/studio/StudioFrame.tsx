'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, ensureSession, uploadVideo, type Video } from '@/lib/api';
import { cn } from '@/lib/utils';
import Button from '@/components/ui/Button';
import { fieldClasses, labelClasses } from '@/components/ui/Input';
import Spinner from '@/components/ui/Spinner';
import StudioChat, { type StudioBridge } from './StudioChat';

type Tool = 'filmcraft' | 'effectcraft';

const TOOLS: { id: Tool; label: string; hint: string; src: string }[] = [
  {
    id: 'filmcraft',
    label: 'Video editor',
    hint: 'FilmCraft: timeline, cuts, transitions, titles, audio.',
    // host=parent: the page hands files in and takes the exports back (postMessage), no downloads
    src: '/studio-apps/filmcraft/index.html?host=parent',
  },
  {
    id: 'effectcraft',
    label: 'Motion graphics',
    hint: 'EffectCraft: layers, keyframes, effects, compositing.',
    src: '/studio-apps/effectcraft/index.html',
  },
];

const VIDEO_EXT = /\.(mp4|mov|webm)$/i;
const MIME: Record<string, string> = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };

// The two apps expose their control API on the iframe's window (same origin, so we can call it).
/* eslint-disable @typescript-eslint/no-explicit-any */
type AppWindow = Window & { filmcraft?: any; effectcraft?: any; effectcraftLoad?: { readyMs?: number } };

/** FilmCraft imports a file into the project bin only; wait for it, then make a sequence from it so it is on the timeline. */
async function placeInFilmCraft(w: AppWindow, name: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const items = await w.filmcraft?.execute?.('project.items', {}).catch(() => null);
    const row = (items?.rows ?? []).find((r: { name?: string }) => r.name === name);
    if (row) {
      await w.filmcraft.execute('file.newSequenceFromClip', { items: [row.item] });
      return;
    }
  }
  throw new Error('the video was sent but did not appear in the project');
}

/** EffectCraft imports into the project panel only: make a composition of the video's size and put it in as a layer. */
async function placeInEffectCraft(w: AppWindow, name: string, durationSec: number | null, url: string): Promise<void> {
  const ec = w.effectcraft;
  // a library video is usually 1080x1920, but read the real size
  const size = await new Promise<{ w: number; h: number; d: number } | null>((resolve) => {
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.onloadedmetadata = () => resolve({ w: el.videoWidth, h: el.videoHeight, d: el.duration });
    el.onerror = () => resolve(null);
    setTimeout(() => resolve(null), 8000);
    el.src = url;
  });
  const dur = durationSec ?? (size && isFinite(size.d) ? size.d : 10);
  await ec.execute('comp.new', {
    name: name.replace(/\.[^.]+$/, ''),
    width: size?.w || 1080,
    height: size?.h || 1920,
    frameRate: 30,
    duration: dur,
  });
  await ec.execute('layer.addItem', { item: name, time: 0 });
}

function mimeOf(name: string): string {
  return MIME[(name.split('.').pop() || '').toLowerCase()] ?? 'video/mp4';
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function safeName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'video';
  return base + '.mp4';
}

export default function StudioFrame() {
  const [tool, setTool] = useState<Tool>('filmcraft');
  const [videos, setVideos] = useState<Video[]>([]);
  const [videoId, setVideoId] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [renders, setRenders] = useState<{ path: string; size: number }[] | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const win = useCallback((): AppWindow | null => (frameRef.current?.contentWindow as AppWindow | null) ?? null, []);

  useEffect(() => {
    apiGet<Video[]>('/videos')
      .then((v) => {
        setVideos(v);
        setVideoId((cur) => cur || v[0]?.id || '');
      })
      .catch((e) => setNote({ kind: 'err', text: (e as Error).message }));
  }, []);

  // A new tool means a new iframe document: wait for it to come up.
  useEffect(() => {
    setReady(false);
    setRenders(null);
    setNote(null);
  }, [tool]);

  // FilmCraft announces itself and hands exports over by postMessage (?host=parent).
  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frameRef.current?.contentWindow) return;
      const m = e.data as { type?: string; name?: string; bytes?: ArrayBuffer; error?: string };
      if (!m || typeof m.type !== 'string') return;
      if (m.type === 'filmcraft:ready') setReady(true);
      else if (m.type === 'filmcraft:failed') setNote({ kind: 'err', text: 'The editor could not start: ' + (m.error ?? 'unknown error') });
      else if (m.type === 'filmcraft:save' && m.bytes && m.name) {
        const name = m.name.split('/').pop() || m.name;
        if (VIDEO_EXT.test(name)) {
          await saveToLibrary(new File([m.bytes], name, { type: mimeOf(name) }));
        } else {
          // projects, captions, project backups...: not videos, give them to the user as a download
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([m.bytes]));
          a.download = name;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // EffectCraft has no ready message: poll for its control API.
  useEffect(() => {
    if (tool !== 'effectcraft' || ready) return;
    const t = setInterval(() => {
      // the API object exists before the app is up: wait for the load marker too
      const w = win();
      if (typeof w?.effectcraft?.addFile === 'function' && w.effectcraftLoad?.readyMs != null) setReady(true);
    }, 500);
    return () => clearInterval(t);
  }, [tool, ready, win]);

  async function saveToLibrary(file: File) {
    setBusy(true);
    try {
      await ensureSession();
      const v = await uploadVideo(file, stripExt(file.name).slice(0, 150) || 'Studio export', '', '');
      setNote({ kind: 'ok', text: 'Saved to the library: ' + v.title });
    } catch (e) {
      setNote({ kind: 'err', text: 'Could not save to the library: ' + (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function openInEditor() {
    const v = videos.find((x) => x.id === videoId);
    const w = win();
    if (!v || !w) return;
    setBusy(true);
    setNote(null);
    try {
      await ensureSession();
      const url = '/api/videos/' + v.id + '/download';
      const name = safeName(v.title);
      if (tool === 'filmcraft') {
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const bytes = await res.arrayBuffer();
        w.postMessage({ type: 'filmcraft:open', name, bytes }, window.location.origin, [bytes]);
        await placeInFilmCraft(w, name);
      } else {
        await w.effectcraft.addFile(url, name);
        await placeInEffectCraft(w, name, v.duration_sec, url);
      }
      setNote({ kind: 'ok', text: 'Sent to the editor: ' + v.title });
    } catch (e) {
      setNote({ kind: 'err', text: 'Could not open the video: ' + (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  // EffectCraft: list what it has rendered, then upload the chosen file.
  async function listRenders() {
    try {
      const files: { path: string; size: number }[] = await win()?.effectcraft?.files();
      const videosOnly = (files ?? []).filter((f) => VIDEO_EXT.test(f.path));
      setRenders(videosOnly);
      if (videosOnly.length === 0) setNote({ kind: 'err', text: 'No rendered video yet: render a comp to mp4/mov/webm first.' });
    } catch (e) {
      setNote({ kind: 'err', text: (e as Error).message });
    }
  }

  async function saveRender(path: string) {
    try {
      const bytes: Uint8Array = await win()?.effectcraft?.readFile(path);
      const name = path.split('/').pop() || 'render.mp4';
      await saveToLibrary(new File([bytes as BlobPart], name, { type: mimeOf(name) }));
      setRenders(null);
    } catch (e) {
      setNote({ kind: 'err', text: (e as Error).message });
    }
  }

  // the editor's control API (same-origin iframe); FilmCraft's web build may not have one
  const getBridge = useCallback((): StudioBridge | null => {
    const w = win();
    return ((tool === 'effectcraft' ? w?.effectcraft : w?.filmcraft) as StudioBridge | undefined) ?? null;
  }, [tool, win]);

  const current = TOOLS.find((t) => t.id === tool)!;

  // Tool switch: a standard tablist, arrows move between the two editors.
  const tabRefs = useRef<Partial<Record<Tool, HTMLButtonElement | null>>>({});
  function onTabKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const i = TOOLS.findIndex((x) => x.id === tool);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % TOOLS.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + TOOLS.length) % TOOLS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TOOLS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    setTool(TOOLS[next].id);
    tabRefs.current[TOOLS[next].id]?.focus();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="tablist" aria-label="Editors" onKeyDown={onTabKey} className="flex border-b border-rule">
          {TOOLS.map((t) => {
            const active = tool === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                id={`studio-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="studio-tabpanel"
                tabIndex={active ? 0 : -1}
                onClick={() => setTool(t.id)}
                className={cn(
                  'h-10 px-3 -mb-px text-sm whitespace-nowrap border-b-2 transition-colors duration-micro',
                  'focus-visible:outline-focus focus-visible:-outline-offset-2 active:bg-paper-3',
                  active ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink hover:bg-paper-2',
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <span className="text-xs text-muted">{current.hint}</span>
      </div>

      <div className="flex flex-wrap items-end gap-3 bg-paper-2 p-3">
        <div className="flex min-w-0 max-w-xs flex-1 flex-col gap-1.5">
          <label className={labelClasses} htmlFor="studio-video">
            Library video
          </label>
          <select
            id="studio-video"
            value={videoId}
            onChange={(e) => setVideoId(e.target.value)}
            className={cn(fieldClasses, 'h-10 cursor-pointer')}
          >
            {videos.length === 0 && <option value="">No videos yet</option>}
            {videos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title}
              </option>
            ))}
          </select>
        </div>
        <Button
          variant="secondary"
          loading={busy}
          disabled={!ready || !videoId}
          onClick={() => void openInEditor()}
        >
          Open in editor
        </Button>

        {tool === 'effectcraft' && (
          <>
            <Button variant="secondary" disabled={!ready || busy} onClick={() => void listRenders()}>
              Save a render to the library
            </Button>
            {renders && renders.length > 0 && (
              <select
                defaultValue=""
                aria-label="Rendered file"
                onChange={(e) => e.target.value && void saveRender(e.target.value)}
                className={cn(fieldClasses, 'h-10 cursor-pointer tabular-nums')}
              >
                <option value="">Choose a file…</option>
                {renders.map((r) => (
                  <option key={r.path} value={r.path}>
                    {r.path} ({(r.size / 1048576).toFixed(1)} MB)
                  </option>
                ))}
              </select>
            )}
          </>
        )}
        {!ready && (
          <span className="inline-flex h-10 items-center gap-2 text-xs text-muted" role="status">
            <Spinner size={12} className="text-muted" /> starting the editor…
          </span>
        )}
      </div>

      {note && (
        <p className={cn('text-sm', note.kind === 'ok' ? 'text-success' : 'text-error')} role="status">
          {note.text}
        </p>
      )}

      <div
        id="studio-tabpanel"
        role="tabpanel"
        aria-labelledby={`studio-tab-${tool}`}
        className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]"
      >
        <div className="relative bg-paper">
          <iframe
            key={tool}
            ref={frameRef}
            src={current.src}
            title={current.label}
            allow="fullscreen; clipboard-read; clipboard-write; autoplay"
            allowFullScreen
            className="block w-full border-0 bg-paper"
            style={{ height: 'calc(100vh - 17rem)', minHeight: 560 }}
          />
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-rule" />
        </div>
        <StudioChat tool={tool} ready={ready} videos={videos} getBridge={getBridge} />
      </div>

      <p className="text-xs text-muted max-w-prose">
        Experimental: both editors are alpha open-source projects. They need a browser with WebGPU (Chrome or
        Edge; WebGL2 is a slower fallback) and work on your computer: the video is not uploaded anywhere until
        you save it to the library.
        {tool === 'filmcraft' &&
          ' In this editor, exporting a video saves it straight to your library; saving a project downloads the project file.'}
      </p>
    </div>
  );
}
