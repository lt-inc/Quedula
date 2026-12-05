'use client';

import { useTranslations } from 'next-intl';
import AuthGuard from '@/components/auth/AuthGuard';
import Button from '@/components/ui/Button';
import PageHeader from '@/components/ui/PageHeader';
import PublicationCalendar from '@/components/calendar/PublicationCalendar';

export default function CalendarPage() {
  const t = useTranslations('calendarPage');
  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-6 py-10">
        <PageHeader
          title={t('title')}
          description={t('subtitle')}
          actions={<Button href="/schedule">{t('newPost')}</Button>}
        />
        <PublicationCalendar />
      </div>
    </AuthGuard>
  );
}
