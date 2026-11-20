'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, ensureSession, uploadVideo, type Video } from '@/lib/api';
import { cn } from '@/lib/utils';
import Spinner from '@/components/ui/Spinner';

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
      } else {
        await w.effectcraft.addFile(url, name);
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

  const current = TOOLS.find((t) => t.id === tool)!;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTool(t.id)}
            className={cn(
              'px-3 py-1.5 rounded-standard text-sm transition-colors',
              tool === t.id
                ? 'text-text-light bg-[rgba(178,182,189,0.1)]'
                : 'text-text-helper hover:text-text-secondary hover:bg-[rgba(178,182,189,0.06)]',
            )}
          >
            {t.label}
          </button>
        ))}
        <span className="text-xs text-text-helper">{current.hint}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-comfortable border border-border-subtle bg-surface-dark p-3">
        <label className="text-xs text-text-helper" htmlFor="studio-video">
          Library video
        </label>
        <select
          id="studio-video"
          value={videoId}
          onChange={(e) => setVideoId(e.target.value)}
          className="min-w-0 max-w-xs flex-1 rounded-standard border border-border-subtle bg-surface-darkest px-2 py-1.5 text-sm text-text-light"
        >
          {videos.length === 0 && <option value="">No videos yet</option>}
          {videos.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!ready || busy || !videoId}
          onClick={() => void openInEditor()}
          className="inline-flex items-center gap-2 rounded-comfortable border border-border-subtle bg-surface-dark px-3 py-1.5 text-sm font-medium text-text-secondary hover:border-[rgba(178,182,189,0.65)] hover:text-text-light disabled:opacity-50"
        >
          {busy && <Spinner size={12} />}
          Open in editor
        </button>

        {tool === 'effectcraft' && (
          <>
            <button
              type="button"
              disabled={!ready || busy}
              onClick={() => void listRenders()}
              className="rounded-comfortable border border-border-subtle px-3 py-1.5 text-sm text-text-secondary hover:border-[rgba(178,182,189,0.65)] disabled:opacity-50"
            >
              Save a render to the library
            </button>
            {renders && renders.length > 0 && (
              <select
                defaultValue=""
                onChange={(e) => e.target.value && void saveRender(e.target.value)}
                className="rounded-standard border border-border-subtle bg-surface-darkest px-2 py-1.5 text-sm text-text-light"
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
          <span className="inline-flex items-center gap-1.5 text-xs text-text-helper">
            <Spinner size={11} color="#656a76" /> starting the editor…
          </span>
        )}
      </div>

      {note && (
        <p className={cn('text-xs', note.kind === 'ok' ? 'text-[#4ade80]' : 'text-[#f87171]')} role="status">
          {note.text}
        </p>
      )}

      <iframe
        key={tool}
        ref={frameRef}
        src={current.src}
        title={current.label}
        allow="fullscreen; clipboard-read; clipboard-write; autoplay"
        allowFullScreen
        className="w-full rounded-card border border-border-subtle bg-black"
        style={{ height: 'calc(100vh - 17rem)', minHeight: 560 }}
      />

      <p className="text-xs text-text-helper">
        Experimental: both editors are alpha open-source projects. They need a browser with WebGPU (Chrome or
        Edge; WebGL2 is a slower fallback) and work on your computer: the video is not uploaded anywhere until
        you save it to the library.
        {tool === 'filmcraft' &&
          ' In this editor, exporting a video saves it straight to your library; saving a project downloads the project file.'}
      </p>
    </div>
  );
}
