'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ensureSession, getVideoDownloadUrl, getVideoPreviewUrl, type Video } from '@/lib/api';
import { formatDuration } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Button from '@/components/ui/Button';
import Skeleton from '@/components/ui/Skeleton';

interface VideoModalProps {
  video: Video;
  onClose: () => void;
  /** Where the video sits in the list the library shows. */
  position?: { current: number; total: number };
  /** Undefined at the ends of the list. */
  onPrev?: () => void;
  onNext?: () => void;
  /** Asks for a confirmed delete; the caller owns the ConfirmDialog. */
  onDelete?: () => void;
}

/**
 * The player on the native <dialog>: focus is trapped while it is open, Esc and a click on
 * the backdrop close it, the arrow keys step through the list.
 */
export default function VideoModal({ video, onClose, position, onPrev, onNext, onDelete }: VideoModalProps) {
  const t = useTranslations('videoModal');
  const { formatBytes, formatDate } = useFormatters();
  const [ready, setReady] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const playerRef = useRef<HTMLVideoElement>(null);

  // The player and the download are plain browser requests that use the cookie, so make
  // sure it is fresh before the first one.
  useEffect(() => {
    let alive = true;
    ensureSession().finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [video.id]);

  // Opening a video (or stepping to the next) is the click that asks for it to play, so
  // start it with sound; a browser that refuses leaves the controls ready.
  useEffect(() => {
    if (ready) playerRef.current?.play().catch(() => undefined);
  }, [ready, video.id]);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      if (d?.open) d.close();
    };
  }, []);

  function onKeyDown(e: React.KeyboardEvent<HTMLDialogElement>) {
    // Leave the arrows to the player's own seek and to form controls.
    const el = e.target as HTMLElement;
    if (el instanceof HTMLVideoElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement) return;
    if (e.key === 'ArrowLeft' && onPrev) {
      e.preventDefault();
      onPrev();
    } else if (e.key === 'ArrowRight' && onNext) {
      e.preventDefault();
      onNext();
    }
  }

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
    <dialog
      ref={ref}
      aria-label={video.title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      onKeyDown={onKeyDown}
      className="bg-paper-3 text-ink shadow-card p-0 w-[min(56rem,calc(100%-2rem))] max-h-[calc(100dvh-2rem)]"
    >
      <div className="flex items-start justify-between gap-4 p-4 border-b border-rule">
        <div className="min-w-0">
          <h2 className="text-lg text-ink truncate">{video.title}</h2>
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-xs text-muted tabular-nums">
            <span>{formatDate(video.created_at)}</span>
            {video.duration_sec != null && <span>{formatDuration(video.duration_sec)}</span>}
            {video.size_bytes != null && <span>{formatBytes(video.size_bytes)}</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {position && (onPrev || onNext) && (
            <>
              <span className="text-xs text-muted tabular-nums px-2">
                {t('position', { current: position.current, total: position.total })}
              </span>
              <IconButton label={t('previous')} onClick={onPrev}>
                <path d="M9 3L5 7l4 4" />
              </IconButton>
              <IconButton label={t('next')} onClick={onNext}>
                <path d="M5 3l4 4-4 4" />
              </IconButton>
            </>
          )}
          <IconButton label={t('close')} onClick={onClose} buttonRef={closeRef}>
            <path d="M3 3l8 8M11 3l-8 8" />
          </IconButton>
        </div>
      </div>

      <div className="bg-paper flex justify-center">
        {ready ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            key={video.id}
            src={getVideoPreviewUrl(video.id)}
            ref={playerRef}
            poster={video.thumbnail_url ?? undefined}
            controls
            playsInline
            className="max-h-[65vh] w-auto max-w-full"
          />
        ) : (
          <Skeleton className="h-[65vh] max-h-[32rem] aspect-[9/16]" />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 p-4">
        <Button href={`/schedule?video=${video.id}`}>{t('schedule')}</Button>
        <Button variant="secondary" href={`/editor?video=${video.id}`}>
          {t('edit')}
        </Button>
        <Button variant="secondary" onClick={download} loading={downloading}>
          {t('download')}
        </Button>
        {onDelete && (
          <Button variant="danger" onClick={onDelete} className="ml-auto">
            {t('delete')}
          </Button>
        )}
      </div>
      {video.hashtags && <p className="px-4 pb-4 -mt-1 text-xs text-muted break-words">{video.hashtags}</p>}
    </dialog>
  );
}

function IconButton({
  label,
  onClick,
  children,
  buttonRef,
}: {
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      disabled={!onClick}
      aria-label={label}
      title={label}
      className="flex h-9 w-9 items-center justify-center text-muted hover:text-ink hover:bg-paper-2 active:bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-40 disabled:pointer-events-none transition-colors duration-micro ease-out"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
    </button>
  );
}
