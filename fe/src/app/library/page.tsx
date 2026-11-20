'use client';

import AuthGuard from '@/components/auth/AuthGuard';
import VideoLibrary from '@/components/library/VideoLibrary';

export default function LibraryPage() {
  return (
    <AuthGuard>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
        <div className="mb-8">
          <h1 className="text-xl font-semibold text-text-light">Library</h1>
          <p className="text-sm text-text-helper mt-0.5">
            Watch your videos and download the originals or finished edits
          </p>
        </div>
        <VideoLibrary />
      </div>
    </AuthGuard>
  );
}
