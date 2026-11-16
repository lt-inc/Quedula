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

// ---- Types ----

export type ScheduleStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'unconfirmed';

export interface Account {
  id: string;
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
  error_message?: string;
}
