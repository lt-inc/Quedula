import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('legal.privacy');
  return { title: t('title') };
}

type Block = { p: string } | { ul: string[] } | { link: { label: string; url: string } };
type SectionData = { title: string; blocks: Block[] };

const EMAIL = 'privacy@legendary-trio.me';

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\{email\})/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part === '{email}') {
          return (
            <a key={i} href={`mailto:${EMAIL}`} className="text-ink underline underline-offset-4 decoration-rule-2 hover:decoration-accent active:text-ink-2 transition-colors duration-micro ease-out">
              {EMAIL}
            </a>
          );
        }
        if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

export default async function PrivacyPage() {
  const t = await getTranslations('legal.privacy');
  const tc = await getTranslations('legal.common');
  const sections = t.raw('sections') as SectionData[];
  return (
    <article className="max-w-container mx-auto px-6 lg:px-16 py-16 lg:py-24">
      <header className="max-w-prose">
        <h1 className="text-display">{t('title')}</h1>
        <p className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
          <span>{tc('legal')}</span>
          <span>{tc('lastUpdated')}</span>
        </p>
      </header>

      <div className="mt-12 max-w-prose space-y-10">
        {sections.map((s) => (
          <Section key={s.title} title={s.title}>
            {s.blocks.map((b, i) =>
              'p' in b ? (
                <p key={i}><Inline text={b.p} /></p>
              ) : 'ul' in b ? (
                <ul key={i}>
                  {b.ul.map((li, j) => (
                    <li key={j}><Inline text={li} /></li>
                  ))}
                </ul>
              ) : (
                <p key={i}><a href={b.link.url}>{b.link.label}</a></p>
              ),
            )}
          </Section>
        ))}
      </div>
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-rule pt-8">
      <h2 className="text-xl mb-4">{title}</h2>
      <div className="space-y-3 text-base text-ink-2 leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_li::marker]:text-muted [&_strong]:text-ink [&_strong]:font-medium">
        {children}
      </div>
    </section>
  );
}
