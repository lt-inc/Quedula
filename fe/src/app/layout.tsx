import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import ClientLayout from '@/components/layout/ClientLayout';
import { SITE_URL } from '@/lib/site';
import '@/styles/globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('seo');
  const title = t('title');
  const description = t('description');
  return {
    metadataBase: new URL(SITE_URL),
    title: { default: title, template: '%s | Quedula' },
    description,
    keywords: t.raw('keywords') as string[],
    applicationName: 'Quedula',
    alternates: { canonical: '/' },
    openGraph: {
      type: 'website',
      siteName: 'Quedula',
      url: '/',
      title,
      description,
      locale: t('ogLocale'),
      images: [{ url: '/logo.png', alt: 'Quedula' }],
    },
    twitter: { card: 'summary', title, description, images: ['/logo.png'] },
    robots: { index: true, follow: true },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const t = await getTranslations('footer');
  const seo = await getTranslations('seo');
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Quedula',
    url: SITE_URL,
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Web',
    description: seo('appDescription'),
    inLanguage: locale,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-surface-darkest text-text-light antialiased">
        <NextIntlClientProvider>
          <ClientLayout>
            {children}
          </ClientLayout>
          <footer className="border-t border-border-subtle py-6 mt-16">
            <div className="max-w-6xl mx-auto px-6 flex items-center justify-between gap-4">
              <p className="text-xs text-[#404450]">
                {t('rights', { year: new Date().getFullYear() })}
              </p>
              <div className="flex items-center gap-4">
                <a href="/privacy" className="text-xs text-text-helper hover:text-text-secondary transition-colors">
                  {t('privacy')}
                </a>
                <a href="/terms" className="text-xs text-text-helper hover:text-text-secondary transition-colors">
                  {t('terms')}
                </a>
              </div>
            </div>
          </footer>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
