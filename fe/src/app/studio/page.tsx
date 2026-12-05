'use client';

import AuthGuard from '@/components/auth/AuthGuard';
import PageHeader from '@/components/ui/PageHeader';
import StudioFrame from '@/components/studio/StudioFrame';

export default function StudioPage() {
  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-4 sm:px-6 py-8">
        <PageHeader
          title="Studio"
          description="A full video editor and a motion-graphics editor that run in your browser. Open a video from your library, work on it, save the result back."
        />
        <StudioFrame />
      </div>
    </AuthGuard>
  );
}
