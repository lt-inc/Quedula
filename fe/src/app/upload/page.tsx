'use client';

import { useTranslations } from 'next-intl';
import Card, { CardHeader } from '@/components/ui/Card';
import UploadForm from '@/components/videos/UploadForm';
import AuthGuard from '@/components/auth/AuthGuard';

export default function UploadPage() {
  const t = useTranslations('uploadPage');
  return (
    <AuthGuard>
    <div className="max-w-2xl mx-auto px-6 py-10">
      <div className="mb-8">
        <h1 className="text-xl font-semibold text-text-light">{t('title')}</h1>
        <p className="text-sm text-text-helper mt-0.5">
          {t('subtitle')}
        </p>
      </div>

      <Card padding="lg">
        <CardHeader
          title={t('cardTitle')}
          description={t('cardDescription')}
        />
        <UploadForm />
      </Card>
    </div>
    </AuthGuard>
  );
}
