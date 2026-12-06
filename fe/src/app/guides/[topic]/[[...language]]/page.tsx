import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Button from '@/components/ui/Button';
import type { Locale } from '@/i18n/config';
import { schedulerGuides, schedulerGuideUrl, schedulerTopics, type SchedulerTopic } from '@/lib/scheduler-guides';
import { publishingDocsUrl } from '@/lib/site';

type Props = { params: Promise<{ topic: string; language?: string[] }> };

async function readParams(params: Props['params']) {
  const { topic, language } = await params;
  if (!Object.hasOwn(schedulerGuides, topic) ||
      (language?.length && (language.length !== 1 || language[0] !== 'ru'))) notFound();
  const slug = topic as SchedulerTopic;
  const locale: Locale = language?.[0] === 'ru' ? 'ru' : 'en';
  return { slug, locale, copy: schedulerGuides[slug][locale] };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, locale, copy } = await readParams(params);
  const canonical = schedulerGuideUrl(slug, locale);
  return {
    title: copy.title,
    description: copy.description,
    alternates: { canonical, languages: { en: schedulerGuideUrl(slug, 'en'), ru: schedulerGuideUrl(slug, 'ru') } },
    openGraph: { title: copy.title, description: copy.description, url: canonical, type: 'article', siteName: 'Quedula', images: ['/logo.png'] },
    twitter: { title: copy.title, description: copy.description, card: 'summary', images: ['/logo.png'] },
  };
}

export default async function SchedulerGuide({ params }: Props) {
  const { slug, locale, copy } = await readParams(params);
  const ru = locale === 'ru';
  const other = schedulerTopics.find((topic) => topic !== slug)!;
  return (
    <article lang={locale}>
      <header className="border-b border-rule bg-paper-2">
        <div className="mx-auto max-w-container px-6 py-14 lg:px-16 lg:py-20">
          <Link href={schedulerGuideUrl(slug, ru ? 'en' : 'ru')} hrefLang={ru ? 'en' : 'ru'} className="text-sm text-muted underline">
            {ru ? 'English' : 'Русский'}
          </Link>
          <h1 className="mt-4 text-3xl sm:text-4xl lg:text-5xl">{copy.title}</h1>
          <p className="lead mt-5 text-ink-2">{copy.lead}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button href="/accounts">{ru ? 'Подключить аккаунт' : 'Connect an account'}</Button>
            <Button href="/calendar" variant="secondary">{ru ? 'Открыть календарь' : 'Open the calendar'}</Button>
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-container gap-12 px-6 py-14 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:px-16">
        <section>
          <h2 className="mb-6">{ru ? 'Как запланировать видео' : 'How to schedule a video'}</h2>
          <ol className="list-decimal space-y-4 border-t border-rule pl-5 pt-5 text-ink-2">
            {copy.steps.map((step) => <li key={step} className="pl-1">{step}</li>)}
          </ol>
        </section>
        <section>
          <h2 className="mb-6">{ru ? 'Частые вопросы' : 'Questions about scheduling'}</h2>
          <dl className="divide-y divide-rule border-y border-rule">
            {copy.details.map(([question, answer]) => (
              <div key={question} className="space-y-2 py-4">
                <dt className="font-medium">{question}</dt>
                <dd className="text-sm text-ink-2">{answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <nav aria-label={ru ? 'Похожие руководства' : 'Related guides'} className="mx-auto flex max-w-container flex-wrap gap-x-6 gap-y-3 px-6 text-sm lg:px-16">
        <Link href={schedulerGuideUrl(other, locale)} className="underline">{schedulerGuides[other][locale].title}</Link>
        <Link href={publishingDocsUrl(locale)} className="underline">{ru ? 'Гайд по API публикаций' : 'Publishing API guide'}</Link>
      </nav>
    </article>
  );
}
