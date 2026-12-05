'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Video } from '@/lib/api';
import { apiGet } from '@/lib/api';
import VideoCard from './VideoCard';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import Skeleton from '@/components/ui/Skeleton';

interface VideoListProps {
  limit?: number;
}

export default function VideoList({ limit }: VideoListProps) {
  const t = useTranslations('videoList');
  const tui = useTranslations('ui');
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    apiGet<Video[]>('/videos')
      .then((data) => alive && setVideos(limit ? data.slice(0, limit) : data))
      .catch((e) => alive && setError((e as Error).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [limit, attempt]);

  if (loading) {
    return (
      <div aria-busy="true">
        {Array.from({ length: Math.min(limit ?? 5, 5) }, (_, i) => (
          <div key={i} className="flex items-center gap-4 py-3 border-b border-rule last:border-0">
            <Skeleton className="w-12 aspect-[9/16] shrink-0" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3 py-4" role="alert">
        <p className="text-sm text-ink">{tui('loadError')}</p>
        <p className="text-xs text-error">{error}</p>
        <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          {tui('retry')}
        </Button>
      </div>
    );
  }

  if (videos.length === 0) {
    return (
      <EmptyState
        compact
        title={t('emptyTitle')}
        action={
          <Button variant="secondary" size="sm" href="/upload">
            {t('emptyAction')}
          </Button>
        }
      />
    );
  }

  return (
    <div>
      {videos.map((v) => (
        <VideoCard key={v.id} video={v} />
      ))}
    </div>
  );
}
