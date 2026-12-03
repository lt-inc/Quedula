'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import AuthGuard from '@/components/auth/AuthGuard';
import PublicationCalendar from '@/components/calendar/PublicationCalendar';

export default function CalendarPage() {
  const t = useTranslations('calendarPage');
  return (
    <AuthGuard>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-8">
          <div>
            <h1 className="text-xl font-semibold text-text-light">{t('title')}</h1>
            <p className="text-sm text-text-helper mt-0.5">
              {t('subtitle')}
            </p>
          </div>
          <Link
            href="/schedule"
            className="text-sm px-[15px] py-[9px] rounded-comfortable bg-action-blue text-white font-medium hover:bg-[#0a50e0] transition-colors duration-150 border border-[rgba(16,96,255,0.5)]"
          >
            {t('newPost')}
          </Link>
        </div>
        <PublicationCalendar />
      </div>
    </AuthGuard>
  );
}
