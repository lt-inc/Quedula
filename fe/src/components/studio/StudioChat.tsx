'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPost, type Video } from '@/lib/api';
import { cn } from '@/lib/utils';
import Button from '@/components/ui/Button';
import { fieldClasses } from '@/components/ui/Input';
import Spinner from '@/components/ui/Spinner';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Conversation in Anthropic's block format (the backend converts it for OpenRouter).
type Block = {
  type: 'text' | 'tool_use' | 'tool_result' | 'image';
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, any>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: string | Block[];
  source?: { type: 'base64'; media_type: string; data: string };
};
type Msg = { role: 'user' | 'assistant'; content: string | Block[] };

type Line =
  | { kind: 'user'; text: string }
  | { kind: 'ai'; text: string }
  | {
      kind: 'tool';
      label: string;
      state: 'run' | 'ok' | 'err';
      detail?: string;
    }
  | { kind: 'err'; text: string };

type StepReply = { content: Block[]; stop_reason: string; cost_usd: number };

const MAX_STEPS = 30; // model calls per user request
const MAX_TEXT = 12000; // characters of one tool result sent back to the model
const KEEP_IMAGES = 2; // only the latest screenshots stay in the conversation (tokens)

export interface StudioBridge {
  execute?: (command: string, params?: any) => Promise<any>;
  request?: (method: string, params?: any) => Promise<any>;
  commands?: () => Promise<any>;
  inspect?: () => Promise<any>;
  screenshot?: (params?: any) => Promise<any>;
  renderFrame?: (params?: any) => Promise<any>;
  addFile?: (fileOrUrl: string | File, name?: string) => Promise<any>;
  importFiles?: (files: File[]) => Promise<any>;
}

interface Props {
  tool: 'filmcraft' | 'effectcraft';
  /** The control object of the editor in the iframe, or null while it is not up / has none. */
  getBridge: () => StudioBridge | null;
  ready: boolean;
  videos: Video[];
}

function clip(s: string, n = MAX_TEXT): string {
  return s.length > n ? s.slice(0, n) + `\n…[truncated, ${s.length - n} more characters]` : s;
}

function asText(v: unknown): string {
  if (v === undefined || v === null) return 'ok';
  if (typeof v === 'string') return clip(v);
  try {
    return clip(JSON.stringify(v));
  } catch {
    return clip(String(v));
  }
}

/** Finds a base64 image anywhere in a result (the shape differs between the editors' methods). */
function findImage(v: any, depth = 0): { mime: string; data: string } | null {
  if (depth > 4 || v == null) return null;
  if (typeof v === 'string') {
    const m = /^data:(image\/[a-z+]+);base64,([\s\S]+)$/.exec(v);
    if (m) return { mime: m[1], data: m[2] };
    if (v.length > 2000 && /^[A-Za-z0-9+/=\s]+$/.test(v.slice(0, 200))) {
      return {
        mime: v.startsWith('/9j/') ? 'image/jpeg' : 'image/png',
        data: v,
      };
    }
    return null;
  }
  if (v instanceof Uint8Array) {
    let s = '';
    for (let i = 0; i < v.length; i += 0x8000) s += String.fromCharCode(...v.subarray(i, i + 0x8000));
    return { mime: v[0] === 0xff ? 'image/jpeg' : 'image/png', data: btoa(s) };
  }
  if (typeof v === 'object') {
    for (const k of Object.keys(v)) {
      const r = findImage(v[k], depth + 1);
      if (r) return r;
    }
  }
  return null;
}

/** Shrinks an image to at most 1024 px on the long side as JPEG: screenshots are big. */
async function shrink(img: { mime: string; data: string }): Promise<{ mime: string; data: string }> {
  try {
    const el = new Image();
    await new Promise<void>((res, rej) => {
      el.onload = () => res();
      el.onerror = () => rej(new Error('bad image'));
      el.src = `data:${img.mime};base64,${img.data}`;
    });
    const k = Math.min(1, 1024 / Math.max(el.width, el.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(el.width * k));
    c.height = Math.max(1, Math.round(el.height * k));
    c.getContext('2d')!.drawImage(el, 0, 0, c.width, c.height);
    return {
      mime: 'image/jpeg',
      data: c.toDataURL('image/jpeg', 0.8).split(',')[1],
    };
  } catch {
    return img;
  }
}

function firstArray(v: any): any[] | null {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) if (Array.isArray(v[k])) return v[k];
  }
  return null;
}

/** Drops the images of all but the latest tool results so the conversation stays small. */
function prepare(msgs: Msg[]): Msg[] {
  let seen = 0;
  const out = msgs.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== 'user' || typeof m.content === 'string') continue;
    const hasImg = m.content.some((b) => b.type === 'tool_result' && Array.isArray(b.content) && b.content.some((c) => c.type === 'image'));
    if (!hasImg) continue;
    if (++seen <= KEEP_IMAGES) continue;
    out[i] = {
      ...m,
      content: m.content.map((b) =>
        b.type === 'tool_result' && Array.isArray(b.content)
          ? {
              ...b,
              content: b.content.map((c) => (c.type === 'image' ? { type: 'text' as const, text: '[earlier image removed]' } : c)),
            }
          : b,
      ),
    };
  }
  return out;
}

export default function StudioChat({ tool, getBridge, ready, videos }: Props) {
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [cost, setCost] = useState(0);
  const msgs = useRef<Msg[]>([]);
  const stop = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const bridge = ready ? getBridge() : null;
  const controllable = !!bridge?.execute;

  // a different editor = a different conversation
  useEffect(() => {
    msgs.current = [];
    setLines([]);
    setCost(0);
  }, [tool]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [lines]);

  const run = useCallback(
    async (name: string, input: Record<string, any>): Promise<{ text: string; image?: { mime: string; data: string } }> => {
      const b = getBridge();
      if (!b) throw new Error('the editor is not available');
      switch (name) {
        case 'list_commands': {
          const all = await b.commands?.();
          const filter = String(input.filter ?? '').toLowerCase();
          const arr = firstArray(all);
          if (!arr) return { text: asText(all) };
          // compact lines: the full list is ~150 KB (700+ commands) and carries shortcuts we do not need
          const line = (c: any) =>
            typeof c === 'string'
              ? c
              : `${c.id} — ${c.label ?? ''}${Array.isArray(c.menu) ? ' [' + c.menu.join(' > ') + ']' : ''}${c.enabled === false ? ' (disabled now)' : ''}\n    params: ${c.params ?? '{}'}`;
          const text = (c: any) => line(c).toLowerCase();
          const words = filter.split(/\s+/).filter(Boolean);
          const hit = words.length ? arr.filter((c) => words.every((w) => text(c).includes(w))) : arr;
          const page = hit.slice(0, 25).map((c) => clip(line(c), 900));
          return {
            text:
              `${hit.length} of ${arr.length} commands match` +
              (hit.length > 25 ? ' (first 25 shown, narrow the filter)' : '') +
              ':\n' +
              page.join('\n'),
          };
        }
        case 'run_command':
          if (!b.execute) throw new Error('this editor has no command API');
          return {
            text: asText(await b.execute(String(input.command), input.params ?? {})),
          };
        case 'inspect':
          return { text: asText(await b.inspect?.()) };
        case 'request':
          if (!b.request) throw new Error('this editor has no request API');
          return {
            text: asText(await b.request(String(input.method), input.params ?? {})),
          };
        case 'screenshot':
        case 'render_frame': {
          // FilmCraft has no frame renderer in the control API: its screenshot shows the Program monitor too
          const res =
            name === 'render_frame' && b.renderFrame ? await b.renderFrame({ comp: input.comp, time: input.time }) : await b.screenshot?.();
          const img = findImage(res);
          if (!img)
            return {
              text: 'no image in the result: ' + asText(res).slice(0, 500),
            };
          return {
            text: name === 'screenshot' || !b.renderFrame ? 'screenshot of the editor window' : 'rendered frame',
            image: await shrink(img),
          };
        }
        case 'list_library_videos':
          return {
            text: JSON.stringify(
              videos.map((v) => ({
                id: v.id,
                title: v.title,
                duration_sec: (v as any).duration_sec ?? (v as any).duration,
              })),
            ),
          };
        case 'add_library_video': {
          const v = videos.find((x) => x.id === input.video_id);
          if (!v) throw new Error('no such library video');
          const fname = v.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.mp4';
          const url = '/api/videos/' + v.id + '/download';
          if (b.addFile) {
            await b.addFile(url, fname); // EffectCraft
          } else if (b.importFiles) {
            // FilmCraft: hand it the file; it reports unsupported media in `errors`
            const res = await fetch(url, { credentials: 'include' });
            if (!res.ok) throw new Error('download failed: HTTP ' + res.status);
            const out = await b.importFiles([new File([await res.blob()], fname, { type: 'video/mp4' })]);
            return { text: 'imported ' + v.title + ': ' + asText(out) };
          } else {
            throw new Error('this editor cannot import files from here');
          }
          return { text: 'imported ' + v.title };
        }
        default:
          throw new Error('unknown tool ' + name);
      }
    },
    [getBridge, videos],
  );

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || running) return;
    setInput('');
    setRunning(true);
    stop.current = false;
    setLines((l) => [...l, { kind: 'user', text }]);
    msgs.current = [...msgs.current, { role: 'user', content: text }];
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        if (stop.current) break;
        const reply = await apiPost<StepReply>('/studio/agent/step', {
          tool,
          messages: prepare(msgs.current),
        });
        setCost((c) => c + (reply.cost_usd || 0));
        const blocks = reply.content ?? [];
        if (blocks.length === 0) break;
        msgs.current = [...msgs.current, { role: 'assistant', content: blocks }];
        for (const b of blocks) if (b.type === 'text' && b.text?.trim()) setLines((l) => [...l, { kind: 'ai', text: b.text! }]);
        const calls = blocks.filter((b) => b.type === 'tool_use');
        if (reply.stop_reason !== 'tool_use' || calls.length === 0) break;

        const results: Block[] = [];
        for (const c of calls) {
          const label = c.name + (c.input && Object.keys(c.input).length ? ' ' + clip(JSON.stringify(c.input), 140) : '');
          const idx = { n: -1 };
          setLines((l) => {
            idx.n = l.length;
            return [...l, { kind: 'tool', label, state: 'run' }];
          });
          let out: {
            text: string;
            image?: { mime: string; data: string };
          } | null = null;
          let err = '';
          try {
            out = stop.current ? null : await run(c.name!, c.input ?? {});
            if (!out) err = 'stopped by the user';
          } catch (e) {
            err = (e as Error)?.message || String(e);
          }
          const detail = err || out!.text.slice(0, 300);
          setLines((l) => l.map((x, i) => (i === idx.n ? { kind: 'tool', label, state: err ? 'err' : 'ok', detail } : x)));
          if (err) {
            results.push({
              type: 'tool_result',
              tool_use_id: c.id,
              is_error: true,
              content: err,
            });
          } else {
            const content: Block[] = [{ type: 'text', text: out!.text }];
            if (out!.image)
              content.push({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: out!.image.mime,
                  data: out!.image.data,
                },
              });
            results.push({ type: 'tool_result', tool_use_id: c.id, content });
          }
        }
        msgs.current = [...msgs.current, { role: 'user', content: results }];
        if (stop.current) break;
        if (step === MAX_STEPS - 1)
          setLines((l) => [
            ...l,
            {
              kind: 'err',
              text: 'Step limit reached: write "continue" to go on.',
            },
          ]);
      }
    } catch (e) {
      setLines((l) => [...l, { kind: 'err', text: (e as Error).message || 'Request failed' }]);
      // an unanswered tool_use would break the next request: rewind to the last complete turn
      const m = msgs.current;
      const last = m[m.length - 1];
      if (last && last.role === 'assistant' && Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_use')) {
        msgs.current = m.slice(0, -1);
      }
    } finally {
      setRunning(false);
    }
  }, [input, running, tool, run]);

  const reset = () => {
    stop.current = true;
    msgs.current = [];
    setLines([]);
    setCost(0);
  };

  return (
    <section
      aria-label="AI assistant"
      className="flex flex-col bg-paper-2 min-h-[360px]"
      style={{ height: 'calc(100vh - 17rem)', minHeight: 560 }}
    >
      <div className="flex items-center justify-between gap-3 h-12 px-4 border-b border-rule">
        <h2 className="text-sm font-medium text-ink">AI assistant</h2>
        <span className="flex items-center gap-2 text-xs text-muted">
          {cost > 0 && (
            <span className="tabular-nums" title="Spent in this chat">
              ${cost.toFixed(3)}
            </span>
          )}
          <Button size="sm" variant="ghost" onClick={reset}>
            New chat
          </Button>
        </span>
      </div>

      <div ref={scroller} className="flex-1 overflow-y-auto px-4 py-4 space-y-3 text-sm" aria-live="polite">
        {lines.length === 0 && (
          <p className="text-sm text-muted">
            {!ready
              ? 'Waiting for the editor to start…'
              : controllable
                ? 'Ask for something: «import my video from the library and add a title that fades in», «make a 5 s intro with a pulsing logo». The assistant presses the editor’s buttons for you, you can watch and undo.'
                : 'This editor does not expose a control API in the web build yet, so the assistant cannot drive it.'}
          </p>
        )}
        {lines.map((l, i) =>
          l.kind === 'user' ? (
            <div key={i} className="ml-6 bg-paper-3 px-3 py-2 text-ink whitespace-pre-wrap">
              {l.text}
            </div>
          ) : l.kind === 'ai' ? (
            <div key={i} className="mr-6 text-ink-2 whitespace-pre-wrap leading-relaxed">
              {l.text}
            </div>
          ) : l.kind === 'tool' ? (
            <div key={i} className="flex items-start gap-2 text-xs text-muted" title={l.detail}>
              <span
                className={cn(
                  'mt-0.5 inline-flex shrink-0',
                  l.state === 'ok' && 'text-success',
                  l.state === 'err' && 'text-error',
                )}
              >
                {l.state === 'run' ? (
                  <Spinner size={12} className="text-muted" label="Running" />
                ) : l.state === 'ok' ? (
                  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" role="img" aria-label="Done">
                    <path d="M2.5 7.5l3 3 6-7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" role="img" aria-label="Failed">
                    <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                )}
              </span>
              <span className="min-w-0 break-words font-mono">
                {l.label}
                {l.state === 'err' && l.detail ? ': ' + l.detail : ''}
              </span>
            </div>
          ) : (
            <p key={i} className="text-xs text-error" role="alert">
              {l.text}
            </p>
          ),
        )}
      </div>

      <form
        className="flex items-end gap-2 border-t border-rule p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={2}
          disabled={!controllable}
          aria-label="Message to the assistant"
          placeholder={controllable ? 'What should I do in the editor?' : 'Not available'}
          className={cn(fieldClasses, 'min-w-0 flex-1 resize-none focus-visible:border-accent')}
        />
        {running ? (
          <Button variant="secondary" onClick={() => (stop.current = true)}>
            Stop
          </Button>
        ) : (
          <Button type="submit" disabled={!controllable || !input.trim()}>
            Send
          </Button>
        )}
      </form>
    </section>
  );
}
