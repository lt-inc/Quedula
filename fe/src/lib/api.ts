import type { PrivacyLevel } from '@/lib/privacy';

const BASE = '/api';

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      message = body.detail || body.message || message;
    } catch {
      // ignore parse error
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// The access token cookie lives only a few minutes; the refresh token lasts
// days. On a 401 we silently trade the refresh token for fresh cookies and
// retry once, so the user is only logged out when the refresh token is gone too.
const NO_REFRESH_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'];

let refreshInFlight: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

async function apiFetch(path: string, init: RequestInit): Promise<Response> {
  const run = () => fetch(`${BASE}${path}`, { ...init, credentials: 'include' });
  const res = await run();
  if (res.status !== 401 || NO_REFRESH_PATHS.includes(path)) return res;
  return (await refreshSession()) ? run() : res;
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await apiFetch(path, { method: 'GET' });
  return handleResponse<T>(res);
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const res = await apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handleResponse<T>(res);
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  const res = await apiFetch(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handleResponse<T>(res);
}

export async function apiDelete(path: string): Promise<void> {
  const res = await apiFetch(path, { method: 'DELETE' });
  await handleResponse<void>(res);
}

export interface UploadProgress {
  percent: number;
  loaded: number;
  total: number;
}

export async function uploadVideo(
  file: File,
  title: string,
  description: string,
  hashtags: string,
  onProgress?: (p: UploadProgress) => void,
): Promise<{ id: string; title: string }> {
  try {
    return await sendUpload(file, title, description, hashtags, onProgress);
  } catch (err) {
    if ((err as { status?: number }).status !== 401 || !(await refreshSession())) throw err;
    return sendUpload(file, title, description, hashtags, onProgress);
  }
}

function sendUpload(
  file: File,
  title: string,
  description: string,
  hashtags: string,
  onProgress?: (p: UploadProgress) => void,
): Promise<{ id: string; title: string }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);
    form.append('title', title);
    form.append('description', description);
    form.append('hashtags', hashtags);

    const xhr = new XMLHttpRequest();
    xhr.withCredentials = true;

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress({
          percent: Math.round((e.loaded / e.total) * 100),
          loaded: e.loaded,
          total: e.total,
        });
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Invalid response from server'));
        }
      } else {
        let message = `HTTP ${xhr.status}`;
        try {
          const body = JSON.parse(xhr.responseText);
          message = body.detail || body.message || message;
        } catch {
          // ignore
        }
        reject(Object.assign(new Error(message), { status: xhr.status }));
      }
    });

    xhr.addEventListener('error', () => reject(new Error('Network error')));
    xhr.addEventListener('abort', () => reject(new Error('Upload aborted')));

    xhr.open('POST', `${BASE}/videos/upload`);
    xhr.send(form);
  });
}

export async function updateVideo(
  videoId: string,
  payload: { title?: string; description?: string | null; hashtags?: string | null },
): Promise<Video> {
  return apiPatch<Video>(`/videos/${videoId}`, payload);
}

export function getVideoPreviewUrl(videoId: string): string {
  return `/api/videos/${videoId}/preview`;
}

export function getVideoDownloadUrl(videoId: string): string {
  return `/api/videos/${videoId}/download`;
}

/**
 * The access-token cookie is short-lived and a plain <video src> / link navigation cannot
 * refresh it, so renew the session first (a cheap authenticated call that refreshes on 401).
 */
export async function ensureSession(): Promise<void> {
  await apiGet('/auth/me').catch(() => undefined);
}

// ---- Types ----

export type ScheduleStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'unconfirmed' | 'paused' | 'cancelled';

export type Platform = 'tiktok' | 'youtube';

export interface Account {
  id: string;
  platform: Platform;
  channel_id: string | null;
  channel_title: string | null;
  channel_url: string | null;
  tiktok_username: string;
  tiktok_nickname: string | null;
  avatar_url: string | null;
  privacy_level_options: { options: string[] };
  max_video_duration_sec: number | null;
  can_post: boolean;
  can_post_reason: string | null;
  comment_disabled: boolean;
  duet_disabled: boolean;
  stitch_disabled: boolean;
  created_at: string;
}

export interface Video {
  id: string;
  title: string;
  description: string | null;
  hashtags: string | null;
  duration_sec: number | null;
  size_bytes: number | null;
  thumbnail_url: string | null;
  created_at: string;
}

export interface Schedule {
  id: string;
  platform: Platform;
  video_id: string;
  video_title: string;
  account_id: string;
  account_username: string;
  scheduled_at: string;
  status: ScheduleStatus;
  caption: string | null;
  privacy_level: PrivacyLevel;
  disable_comments: boolean;
  disable_duet: boolean;
  disable_stitch: boolean;
  brand_content_toggle: boolean;
  brand_organic_toggle: boolean;
  youtube_title: string | null;
  youtube_description: string | null;
  youtube_tags: string[] | null;
  youtube_privacy: string | null;
  youtube_made_for_kids: boolean;
  youtube_category_id: string | null;
  youtube_video_id: string | null;
  youtube_url: string | null;
  youtube_privacy_actual: string | null;
  error_message?: string;
}

// ---- Video Editor (see EDITOR.md) ----

export type ReframeMode = 'blur' | 'crop' | 'fit';
export type CaptionStyle = 'classic' | 'bold' | 'karaoke';
export type RelightDirection = 'left' | 'right' | 'top' | 'bottom' | 'front';

export interface ColorSpec {
  brightness?: number;
  contrast?: number;
  saturation?: number;
  gamma?: number;
  temperature?: number;
  tint?: number;
  shadows?: number;
  highlights?: number;
  vibrance?: number;
  vignette?: number;
  sharpen?: number;
  grain?: number;
  lut?: string;
  lut_strength?: number;
}

export interface EditSpec {
  clip_frame?: string;
  framing?: 'fit' | 'fill';
  trim?: { start: number; end: number };
  cut_silence?: { threshold_db: number; min_silence: number };
  speed?: number;
  reframe?: { mode: ReframeMode };
  denoise?: number;
  color?: ColorSpec;
  fade?: { in: number; out: number };
  audio?: { normalize?: boolean; denoise?: boolean };
  /** Free-form effect written by the AI planner: an ffmpeg filter chain (allowlisted on the server). */
  custom?: { vf: string; description?: string };
  ai?: {
    remove_bg?: {
      background:
        | { kind: 'color'; color: string }
        | { kind: 'blur'; radius: number }
        | { kind: 'video'; video_id: string; x?: number; y?: number; zoom?: number };
    };
    glow?: { color: string; intensity: number; size: number };
    relight?: { direction: RelightDirection; intensity: number; warmth: number };
    captions?: { language: string; style: CaptionStyle };
  };
}

export interface EditorCapabilities {
  clip_ai: boolean;
  gpu_online: boolean;
  gpu_caps: string[]; // AI ops the worker can run: remove_bg | glow | relight | captions
  planner_enabled: boolean;
  luts: { id: string; name: string }[];
  presets: { id: string; name: string; description: string; color: ColorSpec }[];
  limits: { max_duration_sec: number };
}

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface EditJob {
  id: string;
  video_id: string;
  output_video_id: string | null;
  title: string;
  spec: EditSpec;
  stage: 'pre' | 'gpu' | 'post';
  status: JobStatus;
  progress: number;
  message: string | null;
  error: string | null;
  cost_usd: number; // OpenRouter spend of the AI planner calls behind this video
  created_at: string;
  finished_at: string | null;
}

export function getEditorCapabilities(): Promise<EditorCapabilities> {
  return apiGet<EditorCapabilities>('/editor/capabilities');
}

export interface PlanResult {
  spec: EditSpec;
  explanation: string;
  cost_usd: number; // this request
  pending_cost_usd: number; // all planner calls for this video that are not in a job yet
}

export function planEdit(prompt: string, current?: EditSpec, videoId?: string): Promise<PlanResult> {
  return apiPost('/editor/plan', { prompt, current, video_id: videoId });
}

export interface Look {
  id: string;
  name: string;
  description: string;
  color?: ColorSpec;
  custom?: { vf: string; description?: string };
  created_at: string;
}

export function listLooks(): Promise<Look[]> {
  return apiGet<Look[]>('/editor/looks');
}

export function createLook(body: {
  name: string;
  description?: string;
  color?: ColorSpec;
  custom?: { vf: string; description?: string };
}): Promise<Look> {
  return apiPost<Look>('/editor/looks', body);
}

export function removeLook(id: string): Promise<void> {
  return apiDelete('/editor/looks/' + id);
}

export function createEditJob(videoId: string, spec: EditSpec, title?: string): Promise<EditJob> {
  return apiPost<EditJob>('/editor/jobs', { video_id: videoId, spec, title: title || undefined });
}

export function listEditJobs(): Promise<EditJob[]> {
  return apiGet<EditJob[]>('/editor/jobs');
}

export function deleteEditJob(id: string): Promise<void> {
  return apiDelete(`/editor/jobs/${id}`);
}

/** Renders one JPEG frame through the colour chain; returns the graded JPEG. */
export async function previewFrame(frame: Blob, spec: EditSpec, signal?: AbortSignal): Promise<Blob> {
  const form = new FormData();
  form.append('frame', frame, 'frame.jpg');
  form.append('spec', JSON.stringify(spec));
  const res = await apiFetch('/editor/preview', { method: 'POST', body: form, signal });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      message = body.detail || body.message || message;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  return res.blob();
}
