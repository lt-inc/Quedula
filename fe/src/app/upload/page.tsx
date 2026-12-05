'use client';

import { useTranslations } from 'next-intl';
import Card, { CardHeader } from '@/components/ui/Card';
import PageHeader from '@/components/ui/PageHeader';
import UploadForm from '@/components/videos/UploadForm';
import AuthGuard from '@/components/auth/AuthGuard';

export default function UploadPage() {
  const t = useTranslations('uploadPage');
  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-4 sm:px-6 py-10">
        <PageHeader title={t('title')} description={t('subtitle')} />
        <Card padding="lg" className="max-w-2xl">
          <CardHeader title={t('cardTitle')} description={t('cardDescription')} />
          <UploadForm />
        </Card>
      </div>
    </AuthGuard>
  );
}
