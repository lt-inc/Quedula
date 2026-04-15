'use client';

import { AuthProvider } from '@/lib/auth';
import Nav from './Nav';

export default function ClientLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <Nav />
      <main className="min-h-[calc(100vh-3.5rem)]">
        {children}
      </main>
    </AuthProvider>
  );
}
