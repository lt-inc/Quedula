'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { Schedule, Video } from '@/lib/api';
import { formatDuration } from '@/lib/utils';
import { Chip, Poster } from '../../../lt-ui/index';
import { pubStates } from './VideoLibrary';
import VideoModal from './VideoModal';

const views = ['recent','ready','planned'] as const;

export default function RecentReels({ videos, schedules }: { videos: Video[]; schedules: Schedule[] }) {
  const t = useTranslations('cinema');
  const empty = useTranslations('videoLibrary');
  const [view,setView] = useState<typeof views[number]>('recent');
  const [selected,setSelected] = useState<Video | null>(null);
  const items = useMemo(() => {
    const states = pubStates(schedules);
    return videos.filter(v => {
      const kind = states.get(v.id)?.kind;
      return view === 'recent' || (view === 'planned' ? kind === 'scheduled' : !kind);
    }).sort((a,b) => b.created_at.localeCompare(a.created_at)).slice(0,4);
  }, [videos,schedules,view]);

  return <section className="mb-10" aria-label={t('recent')}>
    <div className="flex items-center justify-between flex-wrap gap-3 mb-5">
      <div className="flex items-center gap-2 flex-wrap">
        {views.map(v => <Chip key={v} pressed={view === v} onClick={() => setView(v)}>{t(v)}</Chip>)}
      </div>
      <Link href="/library" className="text-sm font-bold text-accent">{t('more')} ↗</Link>
    </div>
    {!items.length && <p className="text-muted py-5" role="status">{empty('noMatchTitle')}</p>}
    <div className="q-gallery">
      {items.map(v => <Poster key={v.id} src={v.thumbnail_url}
        duration={v.duration_sec == null ? undefined : formatDuration(v.duration_sec)}
        onClick={() => setSelected(v)} aria-label={t('open')+' · '+v.title}>
        <span className="q-play" aria-hidden="true">▶</span>{v.title}
      </Poster>)}
    </div>
    {selected && <VideoModal video={selected} onClose={() => setSelected(null)} />}
  </section>;
}
