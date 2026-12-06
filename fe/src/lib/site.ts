export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.quedula.me').replace(/\/$/, '');
export const publishingDocsPath = '/developers/api';

export function publishingDocsUrl(locale: string) {
  return locale === 'ru' ? publishingDocsPath + '/ru' : publishingDocsPath;
}
