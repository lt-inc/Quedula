import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Quedula — Schedule TikTok Posts Automatically',
};

const features = [
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
        <path d="M10 2a8 8 0 100 16A8 8 0 0010 2zm0 3.5v4.75l3 1.75" stroke="#656a76" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    ),
    title: 'Scheduled Publishing',
    description: 'Set the exact date and time for each post. Publish while you sleep.',
  },
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
        <rect x="3" y="3" width="14" height="14" rx="3" stroke="#656a76" strokeWidth="1.4"/>
        <path d="M7 9l2.5 2.5L13 7" stroke="#656a76" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    ),
    title: 'Multi-Account',
    description: 'Connect multiple TikTok accounts and manage them from one place.',
  },
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
        <path d="M4 10h12M10 4v12" stroke="#656a76" strokeWidth="1.4" strokeLinecap="round"/>
      </svg>
    ),
    title: 'Simple Upload',
    description: 'Drag & drop MP4, MOV or WebM files up to 500 MB and preview them before posting.',
  },
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
        <circle cx="10" cy="10" r="7" stroke="#656a76" strokeWidth="1.4"/>
        <path d="M10 7v3l2 2" stroke="#656a76" strokeWidth="1.4" strokeLinecap="round"/>
      </svg>
    ),
    title: 'Privacy Controls',
    description: 'Choose visibility per post: public, friends, or private.',
  },
];

export default function Landing() {
  return (
    <div>
      {/* Hero */}
      <section className="bg-surface-darkest border-b border-border-subtle">
        <div className="max-w-5xl mx-auto px-6 pt-24 pb-28 text-center">
          {/* Tag */}
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-comfortable border border-border-subtle bg-surface-dark text-xs text-text-helper mb-8">
            <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e]" />
            Plan your TikTok posts ahead
          </div>

          <h1
            className="font-semibold text-text-light tracking-tight leading-[1.08]"
            style={{ fontSize: 'clamp(42px, 7vw, 82px)' }}
          >
            Schedule TikTok Posts
            <br />
            <span className="text-[#4a6fa5]">Automatically</span>
          </h1>

          <p className="mt-6 text-lg text-text-secondary max-w-xl mx-auto leading-relaxed" style={{ fontSize: '20px' }}>
            Connect your TikTok accounts, upload videos, set a time — and we handle the rest.
            No manual publishing, no missed windows.
          </p>

          <div className="mt-10 flex items-center justify-center gap-3 flex-wrap">
            <a
              href="/register"
              className="inline-flex items-center gap-2 text-sm px-5 py-3 rounded-comfortable
                bg-action-blue text-white font-semibold hover:bg-[#0a50e0]
                transition-colors duration-150 border border-[rgba(16,96,255,0.4)]"
            >
              Get Started Free
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M3 7h8M7.5 3.5L11 7l-3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </a>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 text-sm px-5 py-3 rounded-comfortable
                bg-surface-dark text-text-secondary font-medium hover:text-text-light
                transition-colors duration-150 border border-border-subtle hover:border-[rgba(178,182,189,0.65)]"
            >
              View Dashboard
            </Link>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="max-w-5xl mx-auto px-6 py-20">
        <p className="text-xs font-semibold uppercase tracking-widest text-text-helper mb-10 text-center">
          Everything you need
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {features.map((f) => (
            <div
              key={f.title}
              className="rounded-card border border-border-subtle bg-surface-dark p-5 shadow-whisper"
            >
              <div className="w-9 h-9 rounded-standard border border-border-subtle bg-[rgba(178,182,189,0.05)] flex items-center justify-center mb-4">
                {f.icon}
              </div>
              <h3 className="text-sm font-semibold text-text-light">{f.title}</h3>
              <p className="text-xs text-text-helper mt-1.5 leading-relaxed">{f.description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="border-t border-border-subtle bg-surface-dark">
        <div className="max-w-5xl mx-auto px-6 py-20">
          <p className="text-xs font-semibold uppercase tracking-widest text-text-helper mb-10 text-center">
            How it works
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              { step: '01', title: 'Connect Account', body: 'Authorize via TikTok OAuth. Your credentials are encrypted and never shared.' },
              { step: '02', title: 'Upload Video', body: 'Drag & drop your video and write the caption with hashtags.' },
              { step: '03', title: 'Schedule & Relax', body: 'Review caption, privacy and disclosure settings, confirm, and pick the publish time. We publish it then and show you the status.' },
            ].map((item) => (
              <div key={item.step} className="flex gap-4">
                <div className="text-3xl font-bold text-[rgba(178,182,189,0.12)] leading-none shrink-0 pt-0.5 w-10">
                  {item.step}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-text-light">{item.title}</h3>
                  <p className="text-xs text-text-helper mt-1.5 leading-relaxed">{item.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA bottom */}
      <section className="max-w-5xl mx-auto px-6 py-20 text-center">
        <h2 className="text-2xl font-semibold text-text-light">Ready to automate?</h2>
        <p className="text-sm text-text-helper mt-2 mb-8">
          Start scheduling TikTok posts in minutes.
        </p>
        <a
          href="/register"
          className="inline-flex items-center gap-2 text-sm px-5 py-3 rounded-comfortable
            bg-action-blue text-white font-semibold hover:bg-[#0a50e0]
            transition-colors duration-150 border border-[rgba(16,96,255,0.4)]"
        >
          Get Started Free
        </a>
      </section>
    </div>
  );
}
