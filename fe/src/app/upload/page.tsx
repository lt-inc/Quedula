'use client';

import Card, { CardHeader } from '@/components/ui/Card';
import UploadForm from '@/components/videos/UploadForm';
import AuthGuard from '@/components/auth/AuthGuard';

export default function UploadPage() {
  return (
    <AuthGuard>
    <div className="max-w-2xl mx-auto px-6 py-10">
      <div className="mb-8">
        <h1 className="text-xl font-semibold text-text-light">Upload Video</h1>
        <p className="text-sm text-text-helper mt-0.5">
          Upload a video to your library and then schedule it for publishing
        </p>
      </div>

      <Card padding="lg">
        <CardHeader
          title="Video File"
          description="Accepted formats: MP4, MOV, AVI, WebM — up to 500 MB"
        />
        <UploadForm />
      </Card>
    </div>
    </AuthGuard>
  );
}
