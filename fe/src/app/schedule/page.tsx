'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import Card, { CardHeader } from '@/components/ui/Card';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import ScheduleForm from '@/components/schedule/ScheduleForm';
import ScheduleList from '@/components/schedule/ScheduleList';
import AuthGuard from '@/components/auth/AuthGuard';

/** Reads ?video=<id> (from "Schedule again" or the library) and preselects it in the composer. */
function Composer({ onScheduled }: { onScheduled: () => void }) {
  const videoParam = useSearchParams().get('video') ?? undefined;
  return <ScheduleForm key={videoParam ?? ''} preselectedVideoId={videoParam} onScheduled={onScheduled} />;
}

function ComposerFallback() {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

export default function SchedulePage() {
  const t = useTranslations('schedulePage');
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-6 py-10">
        <PageHeader title={t('title')} description={t('subtitle')} />

        <div className="space-y-8">
          <Card padding="lg" as="section">
            <CardHeader title={t('formTitle')} description={t('formDescription')} />
            <Suspense fallback={<ComposerFallback />}>
              <Composer onScheduled={() => setRefreshKey((k) => k + 1)} />
            </Suspense>
          </Card>

          <Card padding="lg" as="section">
            <CardHeader title={t('listTitle')} description={t('listDescription')} />
            <ScheduleList refreshKey={refreshKey} />
          </Card>
        </div>
      </div>
    </AuthGuard>
  );
}
