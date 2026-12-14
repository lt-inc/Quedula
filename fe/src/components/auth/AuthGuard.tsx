'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import Spinner from '@/components/ui/Spinner';

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) {
      // ltID finishes on /dashboard. Preserve only known destinations in this tab.
      try {
        const path = window.location.pathname;
        if (['/api-access', '/clips', '/library'].includes(path)) sessionStorage.setItem('q.return', path);
        else sessionStorage.removeItem('q.return');
      } catch { /* Storage is optional. */ }
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60dvh]">
        <Spinner size={24} className="text-muted" />
      </div>
    );
  }

  if (!user) return null;

  return <>{children}</>;
}
