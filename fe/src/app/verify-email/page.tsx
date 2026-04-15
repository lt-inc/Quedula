'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Spinner from '@/components/ui/Spinner';

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get('error');

  // If there's a token param, the backend /auth/verify-email handles it
  // and redirects to /dashboard?verified=true on success.
  // This page is only shown on error or when user lands here directly.

  if (error) {
    return (
      <div className="text-center">
        <div className="w-12 h-12 rounded-full bg-[#f05252]/10 border border-[#f05252]/20 flex items-center justify-center mx-auto mb-4">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path d="M18 6L6 18M6 6l12 12" stroke="#f05252" strokeWidth="2" strokeLinecap="round"/>
          </svg>
        </div>
        <h1 className="text-xl font-semibold text-text-light mb-2">Verification failed</h1>
        <p className="text-sm text-text-helper mb-6 leading-relaxed">
          This verification link is invalid or has expired.
        </p>
        <Link href="/dashboard" className="text-sm text-link-blue hover:underline">
          Go to dashboard →
        </Link>
      </div>
    );
  }

  return (
    <div className="text-center">
      <div className="w-12 h-12 rounded-full bg-action-blue/10 border border-action-blue/20 flex items-center justify-center mx-auto mb-4">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
          <path d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" stroke="#1060ff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </div>
      <h1 className="text-xl font-semibold text-text-light mb-2">Verify your email</h1>
      <p className="text-sm text-text-helper mb-6 leading-relaxed">
        Check your inbox for a verification link. It may take a minute to arrive.
      </p>
      <Link href="/dashboard" className="text-sm text-link-blue hover:underline">
        Go to dashboard →
      </Link>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] px-6">
      <div className="w-full max-w-sm">
        <Suspense fallback={
          <div className="flex justify-center py-12">
            <Spinner size={20} color="#656a76" />
          </div>
        }>
          <VerifyEmailContent />
        </Suspense>
      </div>
    </div>
  );
}
