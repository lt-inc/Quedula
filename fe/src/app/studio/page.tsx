'use client';

import AuthGuard from '@/components/auth/AuthGuard';
import StudioFrame from '@/components/studio/StudioFrame';

export default function StudioPage() {
  return (
    <AuthGuard>
      <div className="max-w-[1500px] mx-auto px-4 sm:px-6 py-8">
        <div className="mb-5">
          <h1 className="text-xl font-semibold text-text-light">Studio</h1>
          <p className="text-sm text-text-helper mt-0.5">
            A full video editor and a motion-graphics editor that run in your browser. Open a video from
            your library, work on it, save the result back.
          </p>
        </div>
        <StudioFrame />
      </div>
    </AuthGuard>
  );
}
