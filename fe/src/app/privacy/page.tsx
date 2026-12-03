import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('legal.privacy');
  return { title: t('title') };
}

type Block = { p: string } | { ul: string[] };
type SectionData = { title: string; blocks: Block[] };

const EMAIL = 'privacy@legendary-trio.me';

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\{email\})/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part === '{email}') {
          return (
            <a key={i} href={`mailto:${EMAIL}`} className="text-link-blue hover:underline">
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
    <div className="max-w-3xl mx-auto px-6 py-14">
      <div className="mb-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-text-helper mb-2">{tc('legal')}</p>
        <h1 className="text-2xl font-semibold text-text-light">{t('title')}</h1>
        <p className="text-sm text-text-helper mt-1">{tc('lastUpdated')}</p>
      </div>

      <div className="space-y-8">
        {sections.map((s) => (
          <Section key={s.title} title={s.title}>
            {s.blocks.map((b, i) =>
              'p' in b ? (
                <p key={i}><Inline text={b.p} /></p>
              ) : (
                <ul key={i}>
                  {b.ul.map((li, j) => (
                    <li key={j}><Inline text={li} /></li>
                  ))}
                </ul>
              ),
            )}
          </Section>
        ))}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-border-subtle pt-8">
      <h2 className="text-base font-semibold text-text-light mb-4">{title}</h2>
      <div className="space-y-3 text-sm text-text-secondary leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_strong]:text-text-light [&_a]:text-link-blue [&_a:hover]:underline">
        {children}
      </div>
    </div>
  );
}
