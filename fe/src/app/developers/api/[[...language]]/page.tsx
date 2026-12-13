import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Button from '@/components/ui/Button';
import {
  accountsExample, endpoints, errorCodes, guide, publishingAgentPath,
  statusExample, tiktokExample, uploadExample, youtubeExample,
} from '@/lib/publishing-guide';
import { publishingDocsPath, publishingDocsUrl } from '@/lib/site';

type Props = { params: Promise<{ language?: string[] }> };

async function readLanguage(params: Props['params']) {
  const { language } = await params;
  if (!language?.length) return 'en';
  if (language.length === 1 && language[0] === 'ru') return 'ru';
  notFound();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const language = await readLanguage(params);
  const { title, description } = guide[language];
  const ruPath = publishingDocsUrl('ru');
  const canonical = publishingDocsUrl(language);
  return {
    title,
    description,
    alternates: { canonical, languages: { en: publishingDocsPath, ru: ruPath, 'x-default': publishingDocsPath } },
    openGraph: {
      title, description, url: canonical, type: 'website', siteName: 'Quedula',
      locale: language === 'ru' ? 'ru_RU' : 'en_US', images: ['/logo.png'],
    },
    twitter: { card: 'summary', title, description, images: ['/logo.png'] },
  };
}

function Code({ children, language = 'Bash' }: { children: string; language?: string }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-rule bg-paper-2">
      <figcaption className="border-b border-rule px-4 py-2 font-mono text-xs text-muted">{language}</figcaption>
      <pre className="whitespace-pre-wrap break-words px-4 py-4 text-[13px] leading-6 text-ink">
        <code>{children}</code>
      </pre>
    </figure>
  );
}

export default async function PublishingGuide({ params }: Props) {
  const language = await readLanguage(params);
  const t = guide[language];
  const sections = [
    ['quickstart', t.quickstart],
    ['publish', t.flow],
    ['reference', t.reference],
    ['errors', t.reliability],
    ['agent', t.agent],
  ];

  return (
    <article lang={language}>
      <header className="border-b border-rule bg-paper-2">
        <div className="mx-auto grid max-w-container gap-10 px-6 py-14 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-center lg:px-16 lg:py-20">
          <div className="min-w-0">
            <Link
              href={language === 'en' ? publishingDocsUrl('ru') : publishingDocsPath}
              hrefLang={language === 'en' ? 'ru' : 'en'}
              className="text-sm text-muted underline hover:text-ink"
            >
              {t.language}
            </Link>
            <h1 className="mt-4 text-3xl sm:text-4xl lg:text-5xl">{t.title}</h1>
            <p className="lead mt-5 text-ink-2">{t.lead}</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button href="/api-access" variant="primary">{t.getKey}</Button>
              <Button href="#agent" variant="secondary">{t.agent}</Button>
            </div>
          </div>
          <div className="min-w-0 rounded-2xl border border-rule-2 bg-paper p-5 sm:p-6">
            <h2 className="text-xl">{t.first}</h2>
            <p className="mb-4 mt-3 text-sm text-ink-2">{t.firstBody}</p>
            <Code>{accountsExample}</Code>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-container gap-10 px-6 pt-12 lg:grid-cols-[12rem_minmax(0,1fr)] lg:px-16">
        <nav aria-label={t.contents} className="self-start lg:sticky lg:top-24">
          <p className="mb-3 text-sm font-medium text-ink">{t.contents}</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-2 border-l border-rule-2 pl-4 text-sm text-muted lg:flex-col">
            {sections.map(([id, title]) => (
              <li key={id}><a href={'#' + id} className="hover:text-ink hover:underline">{title}</a></li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-14">
          <section id="quickstart" className="space-y-5">
            <h2>{t.quickstart}</h2>
            <ol className="list-decimal space-y-3 pl-6 text-ink-2">
              {t.steps.map((step) => <li key={step} className="pl-1">{step}</li>)}
            </ol>
            <p className="rounded-xl border border-rule bg-paper-2 p-4 text-sm text-ink-2">{t.secret}</p>
          </section>

          <section id="publish" className="space-y-8 border-t border-rule pt-8">
            <h2>{t.flow}</h2>
            {[
              [t.upload, t.uploadBody, uploadExample, 'Bash'],
              [t.schedule, t.scheduleBody, youtubeExample, 'Bash'],
              [t.tiktok, t.tiktokBody, tiktokExample, 'JSON · POST /schedules'],
              [t.track, t.trackBody, statusExample, 'Bash'],
            ].map(([title, body, example, label]) => (
              <div key={title} className="space-y-3">
                <h3>{title}</h3>
                <p className="text-ink-2">{body}</p>
                <Code language={label}>{example}</Code>
              </div>
            ))}
          </section>

          <section id="reference" className="space-y-4 border-t border-rule pt-8">
            <h2>{t.reference}</h2>
            <p className="break-words text-ink-2">{t.referenceIntro}</p>
            <div className="overflow-x-auto rounded-xl border border-rule">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-paper-2">
                  <tr><th scope="col" className="p-3">{t.operation}</th><th scope="col" className="p-3">{t.purpose}</th></tr>
                </thead>
                <tbody>
                  {endpoints.map(([method, path], index) => (
                    <tr key={method + path} className="border-t border-rule">
                      <th scope="row" className="p-3 font-normal">
                        <span className="mr-2 inline-block font-mono text-xs font-semibold text-ink">{method}</span>
                        <code className="text-xs text-ink-2">{path}</code>
                      </th>
                      <td className="p-3 text-ink-2">{t.endpoints[index]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section id="errors" className="space-y-4 border-t border-rule pt-8">
            <h2>{t.reliability}</h2>
            <p className="text-ink-2">{t.retry}</p>
            <p className="text-ink-2">{t.status}</p>
            <dl className="divide-y divide-rule rounded-xl border border-rule text-sm">
              {errorCodes.map((code, index) => (
                <div key={code} className="grid grid-cols-[3rem_1fr] gap-2 p-3">
                  <dt className="font-mono font-semibold">{code}</dt>
                  <dd className="text-ink-2">{t.errors[index]}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section id="agent" className="space-y-4 rounded-2xl border border-rule-2 bg-paper-2 p-5 sm:p-8">
            <h2>{t.agent}</h2>
            <p className="text-ink-2">{t.agentBody}</p>
            <div className="flex flex-wrap items-center gap-4">
              {['mcp', 'n8n', 'webhooks'].map(topic => (
                <Link key={topic} className="underline" href={'/guides/' + topic + (language === 'ru' ? '/ru' : '')}>{topic === 'mcp' ? 'MCP' : topic}</Link>
              ))}
              <a href={publishingAgentPath} download className="text-sm font-medium underline underline-offset-4">{t.download}</a>
              <a href={publishingAgentPath} className="text-sm text-muted underline underline-offset-4 hover:text-ink">{t.openAgent}</a>
            </div>
          </section>
        </div>
      </div>
    </article>
  );
}
