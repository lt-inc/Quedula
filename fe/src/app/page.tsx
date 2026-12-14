import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import CinemaDemo from '@/components/CinemaDemo';
import Button from '@/components/ui/Button';
import { schedulerGuides, schedulerGuideUrl, schedulerTopics } from '@/lib/scheduler-guides';
import { publishingDocsUrl } from '@/lib/site';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('landing');
  return { title: t('metaTitle') };
}

const featureKeys = ['scheduled', 'multi', 'upload', 'privacy'] as const;
const stepKeys = ['step1', 'step2', 'step3'] as const;

export default async function Landing() {
  const t = await getTranslations('landing');
  const locale = await getLocale() === 'ru' ? 'ru' : 'en';

  return (
    <div>
      <div className="q-glow">
        <div className="q-hero">
          <section className="settle">
            <span className="q-kicker">TikTok + YouTube Shorts</span>
            <h1>{t('heroLine1')}{' '}<br />{t('heroLine2')}</h1>
            <p className="text-ink-2 max-w-[42ch] sm:text-lg">{t('heroBody')}</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button href="/register">{t('getStarted')} <span aria-hidden="true">→</span></Button>
              <Button href="/clips" variant="secondary">{t('clips')}</Button>
            </div>
            <p className="mt-5 text-sm text-muted">{t('tag')}</p>
          </section>
          <CinemaDemo />
        </div>
      </div>

      <section className="bg-paper-2 border-y border-rule">
        <div className="max-w-container mx-auto px-6 lg:px-16 py-14 grid lg:grid-cols-2 gap-10 items-center">
          <div>
            <h2 className="text-3xl">{t('apiTitle')}</h2>
            <p className="mt-4 text-ink-2 max-w-[52ch]">{t('apiText')}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button href="/api-access">{t('apiStart')}</Button>
              <Button href={publishingDocsUrl(locale)} variant="secondary">{t('apiGuide')}</Button>
            </div>
          </div>
          <div className="min-w-0 bg-paper rounded-card border border-rule px-6 py-3 font-mono text-sm">
            {['GET /api/v1/accounts', 'POST /api/v1/videos/upload', 'POST /api/v1/schedules', 'GET /api/v1/schedules/{id}/status'].map((request) => (
              <div key={request} className="flex gap-3 py-4 border-b last:border-0 border-rule">
                <span className="w-12 shrink-0 text-accent">{request.split(' ')[0]}</span>
                <code className="break-all">{request.split(' ')[1]}</code>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="max-w-container mx-auto px-6 lg:px-16 py-20 lg:py-28">
        <h2 className="text-3xl lg:text-[2.5rem]">{t('everything')}</h2>
        <ul className="q-feature">
          {featureKeys.map((key) => (
            <li
              key={key}
              className="lt-card"
            >
              <h3 className="display text-xl">{t(`features.${key}.title`)}</h3>
              <p className="text-base text-ink-2 max-w-[60ch]">{t(`features.${key}.description`)}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* How it works: the three stages as a night log */}
      <section className="bg-paper-2">
        <div className="max-w-container mx-auto px-6 lg:px-16 py-20 lg:py-28">
          <h2 className="text-3xl lg:text-[2.5rem]">{t('how.title')}</h2>
          <ol className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-10 md:gap-8">
            {stepKeys.map((key, i) => (
              <li key={key} className="border-t border-rule-2 pt-6">
                <span className="fig text-figure text-accent" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <h3 className="display text-xl mt-6">{t(`how.${key}.title`)}</h3>
                <p className="mt-3 text-base text-ink-2 max-w-[44ch]">{t(`how.${key}.body`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-container px-6 pt-14 lg:px-16">
        <h2>{locale === 'ru' ? 'Гайды по публикациям' : 'Publishing guides'}</h2>
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {schedulerTopics.map((topic) => (
            <li key={topic} className="border-t border-rule py-4">
              <Link href={schedulerGuideUrl(topic, locale)} className="font-medium underline underline-offset-4">
                {schedulerGuides[topic][locale].title}
              </Link>
            </li>
          ))}
          <li className="border-t border-rule py-4">
            <Link href={publishingDocsUrl(locale)} className="font-medium underline underline-offset-4">
              {locale === 'ru' ? 'API публикаций' : 'Publishing API'}
            </Link>
          </li>
        </ul>
      </section>

      {/* Close: one line and the action, once */}
      <section className="max-w-container mx-auto px-6 lg:px-16 py-20 lg:py-28">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-8">
          <div className="min-w-0">
            <h2 className="text-3xl lg:text-[2.5rem]">{t('cta.title')}</h2>
            <p className="mt-4 text-base text-ink-2">{t('cta.body')}</p>
          </div>
          <Button href="/register" variant="primary" className="self-start md:self-auto">
            {t('getStarted')}
          </Button>
        </div>
      </section>
    </div>
  );
}
