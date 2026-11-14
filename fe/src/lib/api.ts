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

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'GET',
    credentials: 'include',
  });
  return handleResponse<T>(res);
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handleResponse<T>(res);
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handleResponse<T>(res);
}

export async function apiDelete(path: string): Promise<void> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'DELETE',
    credentials: 'include',
  });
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
        reject(new Error(message));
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
