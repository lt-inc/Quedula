'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Card, { CardHeader } from '@/components/ui/Card';
import ScheduleForm from '@/components/schedule/ScheduleForm';
import ScheduleList from '@/components/schedule/ScheduleList';
import AuthGuard from '@/components/auth/AuthGuard';

export default function SchedulePage() {
  const t = useTranslations('schedulePage');
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <AuthGuard>
    <div className="max-w-6xl mx-auto px-6 py-10">
      <div className="mb-8">
        <h1 className="text-xl font-semibold text-text-light">{t('title')}</h1>
        <p className="text-sm text-text-helper mt-0.5">
          {t('subtitle')}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        {/* Form — narrower column */}
        <div className="lg:col-span-2">
          <Card padding="lg">
            <CardHeader
              title={t('formTitle')}
              description={t('formDescription')}
            />
            <ScheduleForm onScheduled={() => setRefreshKey((k) => k + 1)} />
          </Card>
        </div>

        {/* List — wider column */}
        <div className="lg:col-span-3">
          <Card padding="lg">
            <CardHeader
              title={t('listTitle')}
              description={t('listDescription')}
            />
            <ScheduleList refreshKey={refreshKey} />
          </Card>
        </div>
      </div>
    </div>
    </AuthGuard>
  );
}
