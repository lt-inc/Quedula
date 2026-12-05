import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import { defaultTheme, isTheme, THEME_COOKIE } from '@/lib/theme';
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
  const themeCookie = (await cookies()).get(THEME_COOKIE)?.value;
  const theme = isTheme(themeCookie) ? themeCookie : defaultTheme;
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
    <html lang={locale} data-theme={theme} suppressHydrationWarning className="overflow-x-clip">
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600&family=Unbounded:wght@300;400&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="overflow-x-clip">
        <NextIntlClientProvider>
          <ClientLayout>
            {children}
          </ClientLayout>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
