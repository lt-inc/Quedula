import { getTranslations } from 'next-intl/server';
import AutomationSettings from '@/components/auth/AutomationSettings';
import AuthGuard from '@/components/auth/AuthGuard';
import PublishingAPISettings from '@/components/auth/PublishingAPISettings';
import PageHeader from '@/components/ui/PageHeader';

export const metadata = { robots: { index: false } };

export default async function ApiAccess() {
  const t = await getTranslations('nav');
  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-6 py-8">
        <PageHeader title={t('apiAccess')} />
        <PublishingAPISettings />
        <AutomationSettings />
      </div>
    </AuthGuard>
  );
}
