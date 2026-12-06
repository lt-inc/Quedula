import type { MetadataRoute } from 'next';
import { publishingDocsUrl, SITE_URL } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return [
    { url: SITE_URL + publishingDocsUrl('en'), lastModified, changeFrequency: 'monthly', priority: 0.7 },
    { url: SITE_URL + publishingDocsUrl('ru'), lastModified, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/`, lastModified, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/privacy`, lastModified, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified, changeFrequency: 'yearly', priority: 0.3 },
  ];
}
