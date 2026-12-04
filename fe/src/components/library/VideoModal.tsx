'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ensureSession, getVideoDownloadUrl, getVideoPreviewUrl, type Video } from '@/lib/api';
import { formatDuration } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Spinner from '@/components/ui/Spinner';

export default function VideoModal({ video, onClose }: { video: Video; onClose: () => void }) {
  const t = useTranslations('videoModal');
  const { formatBytes, formatDate } = useFormatters();
  const [ready, setReady] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  // The player and the download are plain browser requests that use the cookie, so make
  // sure it is fresh before the first one.
  useEffect(() => {
    let alive = true;
    ensureSession().finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [video.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  async function download() {
    setDownloading(true);
    try {
      await ensureSession();
      const a = document.createElement('a');
      a.href = getVideoDownloadUrl(video.id);
      a.download = ''; // the server's Content-Disposition names the file
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => setDownloading(false), 1200);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={video.title}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-3xl max-h-full overflow-y-auto rounded-card border border-border-subtle bg-surface-dark shadow-whisper">
        <div className="flex items-start justify-between gap-4 p-4 border-b border-border-subtle">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-text-light truncate">{video.title}</h2>
            <p className="text-xs text-text-helper mt-0.5">
              {formatDate(video.created_at)}
              {video.duration_sec != null ? ` · ${formatDuration(video.duration_sec)}` : ''}
              {video.size_bytes != null ? ` · ${formatBytes(video.size_bytes)}` : ''}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="shrink-0 rounded-standard px-2 py-1 text-text-helper hover:text-text-light hover:bg-[rgba(178,182,189,0.08)]"
          >
            ✕
          </button>
        </div>

        <div className="bg-black flex justify-center">
          {ready ? (
            <video
              key={video.id}
              src={getVideoPreviewUrl(video.id)}
              controls
              autoPlay
              playsInline
              className="max-h-[70vh] w-auto max-w-full"
            />
          ) : (
            <div className="flex h-64 items-center justify-center">
              <Spinner size={20} color="#656a76" />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 p-4">
          <button
            type="button"
            onClick={download}
            disabled={downloading}
            className="inline-flex items-center gap-2 rounded-comfortable border border-border-subtle bg-surface-dark px-[15px] py-[9px] text-sm font-medium text-text-secondary hover:border-[rgba(178,182,189,0.65)] hover:text-text-light disabled:opacity-60"
          >
            {downloading ? <Spinner size={14} /> : null}
            {t('download')}
          </button>
          <Link
            href="/schedule"
            className="rounded-comfortable px-[15px] py-[9px] text-sm text-text-helper hover:text-text-secondary hover:bg-[rgba(178,182,189,0.06)]"
          >
            {t('schedule')}
          </Link>
          <Link
            href="/editor"
            className="rounded-comfortable px-[15px] py-[9px] text-sm text-text-helper hover:text-text-secondary hover:bg-[rgba(178,182,189,0.06)]"
          >
            {t('edit')}
          </Link>
          {video.hashtags && <span className="ml-auto text-xs text-text-helper truncate">{video.hashtags}</span>}
        </div>
      </div>
    </div>
  );
}
