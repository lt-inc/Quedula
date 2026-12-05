'use client';

import { Suspense } from 'react';
import { useTranslations } from 'next-intl';
import AuthGuard from '@/components/auth/AuthGuard';
import Button from '@/components/ui/Button';
import PageHeader from '@/components/ui/PageHeader';
import VideoLibrary, { VideoLibrarySkeleton } from '@/components/library/VideoLibrary';

export default function LibraryPage() {
  const t = useTranslations('libraryPage');
  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-4 sm:px-6 py-10">
        <PageHeader
          title={t('title')}
          description={t('subtitle')}
          actions={<Button href="/upload">{t('upload')}</Button>}
        />
        {/* The search, sort and filter are read from the URL. */}
        <Suspense fallback={<VideoLibrarySkeleton />}>
          <VideoLibrary />
        </Suspense>
      </div>
    </AuthGuard>
  );
}
