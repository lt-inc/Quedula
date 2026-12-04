'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Video } from '@/lib/api';
import { apiGet } from '@/lib/api';
import VideoCard from './VideoCard';
import Spinner from '@/components/ui/Spinner';

interface VideoListProps {
  limit?: number;
}

export default function VideoList({ limit }: VideoListProps) {
  const t = useTranslations('videoList');
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiGet<Video[]>('/videos')
      .then((data) => setVideos(limit ? data.slice(0, limit) : data))
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [limit]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10">
        <Spinner size={20} color="#656a76" />
      </div>
    );
  }

  if (error) {
    return <p className="text-sm text-[#f87171] py-4">{error}</p>;
  }

  if (videos.length === 0) {
    return (
      <p className="text-sm text-text-helper py-4">
        {t.rich('empty', {
          link: (chunks) => <a href="/upload" className="text-link-blue hover:underline">{chunks}</a>,
        })}
      </p>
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
