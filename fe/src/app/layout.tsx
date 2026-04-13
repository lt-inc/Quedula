import type { Metadata } from 'next';
import Nav from '@/components/layout/Nav';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: {
    default: 'naebalus — TikTok Scheduling',
    template: '%s | naebalus',
  },
  description: 'Schedule TikTok posts automatically. Connect your accounts, upload videos, and publish on your timeline.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-surface-darkest text-text-light antialiased">
        <Nav />
        <main className="min-h-[calc(100vh-3.5rem)]">
          {children}
        </main>
        <footer className="border-t border-border-subtle py-6 mt-16">
          <div className="max-w-6xl mx-auto px-6 flex items-center justify-between gap-4">
            <p className="text-xs text-[#404450]">
              &copy; {new Date().getFullYear()} naebalus. All rights reserved.
            </p>
            <div className="flex items-center gap-4">
              <a href="/privacy" className="text-xs text-text-helper hover:text-text-secondary transition-colors">
                Privacy Policy
              </a>
              <a href="/terms" className="text-xs text-text-helper hover:text-text-secondary transition-colors">
                Terms of Service
              </a>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
