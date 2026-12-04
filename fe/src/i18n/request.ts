import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { defaultLocale, isLocale, LOCALE_COOKIE, type Locale } from './config';
import { messageFiles } from './namespaces';

async function detectLocale(): Promise<Locale> {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  const accept = (await headers()).get('accept-language') ?? '';
  const preferred = accept.split(',')[0]?.trim().slice(0, 2).toLowerCase();
  return isLocale(preferred) ? preferred : defaultLocale;
}

export default getRequestConfig(async () => {
  const locale = await detectLocale();
  const parts = await Promise.all(
    messageFiles.map(async (file) => (await import(`../../messages/${locale}/${file}.json`)).default),
  );
  return { locale, messages: Object.assign({}, ...parts) };
});
