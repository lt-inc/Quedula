import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { schedulerGuides, schedulerGuideUrl, schedulerTopics } from '@/lib/scheduler-guides';
import { publishingDocsUrl } from '@/lib/site';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('landing');
  return { title: t('metaTitle') };
}

const featureKeys = ['scheduled', 'multi', 'upload', 'privacy'] as const;
const stepKeys = ['step1', 'step2', 'step3'] as const;

// A sample of the queue, labelled as such: titles are placeholders, no figures are claimed.
const sampleRows = [
  { key: 'row1', hour: '09:00', status: 'published' },
  { key: 'row2', hour: '13:30', status: 'publishing' },
  { key: 'row3', hour: '19:00', status: 'pending' },
  { key: 'row4', hour: '21:45', status: 'pending' },
] as const;

export default async function Landing() {
  const t = await getTranslations('landing');
  const locale = await getLocale() === 'ru' ? 'ru' : 'en';

  return (
    <div>
      {/* Hero: head, one sentence, the pair; beside it the queue the product keeps */}
      <section className="border-b border-rule">
        <div className="max-w-container mx-auto px-6 lg:px-16 py-16 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
          <div className="settle lg:col-span-7 min-w-0">
            <h1 className="text-hero max-w-[16ch]">
              {t('heroLine1')} {t('heroLine2')}
            </h1>
            <p className="mt-6 text-lg text-ink-2 max-w-[44ch]">{t('heroBody')}</p>
            <div className="mt-10 flex flex-wrap items-center gap-3">
              <Button href="/register" variant="primary">
                {t('getStarted')}
              </Button>
              <Button href="/dashboard" variant="secondary">
                {t('viewDashboard')}
              </Button>
            </div>
            <p className="mt-6 text-sm text-muted">{t('tag')}</p>
          </div>

          <figure data-slot="product" className="lg:col-span-5 min-w-0 m-0 bg-paper-2 p-6">
            <figcaption className="text-sm text-muted">{t('sample.label')}</figcaption>
            <ol className="mt-4">
              {sampleRows.map((row) => (
                <li
                  key={row.key}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 py-3 border-t border-rule"
                >
                  <span className="fig text-xl text-ink">{row.hour}</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink truncate">{t(`sample.${row.key}`)}</span>
                    <span className="block text-xs text-muted">TikTok</span>
                  </span>
                  <Badge status={row.status} />
                </li>
              ))}
            </ol>
          </figure>
        </div>
      </section>

      {/* What it does: hairline rows, expanded title left, the sentence right */}
      <section className="max-w-container mx-auto px-6 lg:px-16 py-20 lg:py-28">
        <h2 className="text-3xl lg:text-[2.5rem]">{t('everything')}</h2>
        <ul className="mt-12">
          {featureKeys.map((key) => (
            <li
              key={key}
              className="grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-8 py-6 border-t border-rule last:border-b"
            >
              <h3 className="display text-xl md:col-span-5">{t(`features.${key}.title`)}</h3>
              <p className="text-base text-ink-2 md:col-span-7 max-w-[60ch]">{t(`features.${key}.description`)}</p>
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
                <span className="fig text-figure text-muted" aria-hidden="true">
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
        <ul className="mt-6 grid gap-4 sm:grid-cols-3">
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
