'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiGet, type Video } from '@/lib/api';
import { formatDuration } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Spinner from '@/components/ui/Spinner';
import VideoModal from './VideoModal';

export default function VideoLibrary() {
  const t = useTranslations('videoLibrary');
  const { formatBytes, formatDate } = useFormatters();
  const [videos, setVideos] = useState<Video[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Video | null>(null);

  useEffect(() => {
    apiGet<Video[]>('/videos')
      .then(setVideos)
      .catch((e) => setError((e as Error).message));
  }, []);

  if (error) return <p className="text-sm text-[#f87171]">{error}</p>;
  if (!videos) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size={20} color="#656a76" />
      </div>
    );
  }
  if (videos.length === 0) {
    return (
      <p className="text-sm text-text-helper">
        {t.rich('empty', {
          link: (chunks) => <Link href="/upload" className="text-link-blue hover:underline">{chunks}</Link>,
        })}
      </p>
    );
  }

  return (
    <>
      <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
        {videos.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              onClick={() => setOpen(v)}
              className="group w-full text-left rounded-card border border-border-subtle bg-surface-dark overflow-hidden hover:border-[rgba(178,182,189,0.45)] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-action-blue"
            >
              <div className="relative aspect-[9/16] bg-[rgba(178,182,189,0.07)]">
                {v.thumbnail_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={v.thumbnail_url}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                <span className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/30">
                  <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden>
                    <circle cx="18" cy="18" r="17" stroke="white" strokeOpacity="0.8" strokeWidth="1.5" />
                    <path d="M14.5 12.5L24 18l-9.5 5.5v-11Z" fill="white" fillOpacity="0.9" />
                  </svg>
                </span>
                {v.duration_sec != null && (
                  <span className="absolute bottom-1.5 right-1.5 rounded-standard bg-black/70 px-1.5 py-0.5 text-[11px] text-white tabular-nums">
                    {formatDuration(v.duration_sec)}
                  </span>
                )}
              </div>
              <div className="p-3">
                <p className="text-sm font-medium text-text-light truncate">{v.title}</p>
                <p className="text-xs text-text-helper mt-0.5 truncate">
                  {formatDate(v.created_at)}
                  {v.size_bytes != null ? ` · ${formatBytes(v.size_bytes)}` : ''}
                </p>
              </div>
            </button>
          </li>
        ))}
      </ul>
      {open && <VideoModal video={open} onClose={() => setOpen(null)} />}
    </>
  );
}
