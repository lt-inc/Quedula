'use client';

import type { Video } from '@/lib/api';
import { formatDuration } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';

interface VideoCardProps {
  video: Video;
}

export default function VideoCard({ video }: VideoCardProps) {
  const { formatBytes, formatDate } = useFormatters();
  return (
    <div className="flex items-center gap-4 py-3 border-b border-rule last:border-0">
      {/* The frame: cut square, a 1px inset outline */}
      <div className="relative w-12 aspect-[9/16] shrink-0 overflow-hidden bg-paper-3 text-muted">
        <span className="absolute inset-0 flex items-center justify-center">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M7 6.5L12.5 9 7 11.5V6.5Z" fill="currentColor" />
          </svg>
        </span>
        {video.thumbnail_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={video.thumbnail_url}
            alt=""
            className="absolute inset-0 w-full h-full object-cover"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
        )}
        <span aria-hidden="true" className="absolute inset-0 pointer-events-none outline outline-1 -outline-offset-1 outline-rule-2" />
      </div>

      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-ink truncate">{video.title}</p>
        <p className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-xs text-muted tabular-nums">
          {video.duration_sec != null && <span>{formatDuration(video.duration_sec)}</span>}
          {video.size_bytes != null && <span>{formatBytes(video.size_bytes)}</span>}
          <span>{formatDate(video.created_at)}</span>
        </p>
        {video.hashtags && <p className="text-xs text-muted mt-1 truncate">{video.hashtags}</p>}
      </div>
    </div>
  );
}
