'use client';

import { useTranslations } from 'next-intl';
import AuthGuard from '@/components/auth/AuthGuard';
import VideoLibrary from '@/components/library/VideoLibrary';

export default function LibraryPage() {
  const t = useTranslations('libraryPage');
  return (
    <AuthGuard>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
        <div className="mb-8">
          <h1 className="text-xl font-semibold text-text-light">{t('title')}</h1>
          <p className="text-sm text-text-helper mt-0.5">
            {t('subtitle')}
          </p>
        </div>
        <VideoLibrary />
      </div>
    </AuthGuard>
  );
}
