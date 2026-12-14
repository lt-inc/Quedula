import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/privacy', '/terms'],
        // Authenticated app screens and API: nothing useful to index.
        disallow: [
          '/api/',
          '/dashboard',
          '/accounts',
          '/upload',
          '/library',
          '/editor',
          '/clips',
          '/api-access',
          '/studio',
          '/schedule',
          '/calendar',
          '/flows',
          '/settings',
          '/login',
          '/register',
          '/forgot-password',
          '/reset-password',
          '/verify-email',
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
