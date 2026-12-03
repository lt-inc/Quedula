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
    <div className="flex items-center gap-4 py-3 border-b border-border-subtle last:border-0">
      {/* Thumbnail */}
      <div className="w-12 h-[68px] rounded-standard bg-[rgba(178,182,189,0.07)] border border-border-subtle overflow-hidden shrink-0 relative">
        <div className="absolute inset-0 flex items-center justify-center">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
            <rect x="2" y="2" width="14" height="14" rx="2" stroke="rgba(178,182,189,0.3)" strokeWidth="1.2"/>
            <path d="M7 6.5L12.5 9 7 11.5V6.5Z" fill="rgba(178,182,189,0.3)"/>
          </svg>
        </div>
        {video.thumbnail_url && (
          <img
            src={video.thumbnail_url}
            alt={video.title}
            className="absolute inset-0 w-full h-full object-cover"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
        )}
      </div>

      {/* Meta */}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-text-light truncate">{video.title}</p>
        <div className="flex items-center gap-3 mt-1 flex-wrap">
          {video.duration_sec !== null && video.duration_sec !== undefined && (
            <span className="text-xs text-text-helper">{formatDuration(video.duration_sec)}</span>
          )}
          {video.size_bytes !== null && video.size_bytes !== undefined && (
            <span className="text-xs text-text-helper">{formatBytes(video.size_bytes)}</span>
          )}
          <span className="text-xs text-[#404450]">{formatDate(video.created_at)}</span>
        </div>
        {video.hashtags && (
          <p className="text-xs text-text-helper mt-0.5 truncate opacity-70">{video.hashtags}</p>
        )}
      </div>
    </div>
  );
}
