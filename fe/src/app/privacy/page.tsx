import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy',
};

export default function PrivacyPage() {
  return (
    <div className="max-w-3xl mx-auto px-6 py-14">
      <div className="mb-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-text-helper mb-2">Legal</p>
        <h1 className="text-2xl font-semibold text-text-light">Privacy Policy</h1>
        <p className="text-sm text-text-helper mt-1">Last updated: April 2026</p>
      </div>

      <div className="prose-custom space-y-8">
        <Section title="Overview">
          <p>
            naebalus (&ldquo;we&rdquo;, &ldquo;us&rdquo;, &ldquo;our&rdquo;) is a SaaS platform for scheduling TikTok publications.
            This Privacy Policy describes what personal data we collect, why we collect it,
            how we store it, and what rights you have over it.
          </p>
        </Section>

        <Section title="What data we collect">
          <p>When you connect a TikTok account, we collect and store:</p>
          <ul>
            <li><strong>TikTok username and display name</strong> — to identify the account in our interface</li>
            <li><strong>Profile avatar URL</strong> — displayed in the accounts list</li>
            <li><strong>OAuth access and refresh tokens</strong> — encrypted at rest, used exclusively to publish videos on your behalf</li>
          </ul>
          <p>
            When you upload a video, we store the video file in encrypted object storage,
            along with the title, description, and hashtags you provide.
          </p>
        </Section>

        <Section title="Why we collect it">
          <p>
            The collected data is used solely for the purpose of this service:
          </p>
          <ul>
            <li>Publishing scheduled videos to TikTok on your behalf at the time you specify</li>
            <li>Displaying your account information in our interface</li>
            <li>Sending you status notifications about scheduled publications</li>
          </ul>
          <p>We do not use your data for advertising, profiling, or any purpose beyond operating the service.</p>
        </Section>

        <Section title="How we store it">
          <p>
            All data is stored in PostgreSQL databases hosted on our infrastructure.
            OAuth tokens are encrypted using AES-256 before being written to the database.
            Video files are stored in S3-compatible object storage with server-side encryption.
          </p>
          <p>
            Access to the database is restricted to internal services only and is not
            accessible from the public internet.
          </p>
        </Section>

        <Section title="Data retention and deletion">
          <p>
            When you disconnect a TikTok account from naebalus, all associated data is deleted
            immediately: tokens, username, avatar, and any pending scheduled posts for that account.
          </p>
          <p>
            Uploaded video files are deleted from storage when you remove them from your library
            or close your account.
          </p>
          <p>
            To request full account deletion, contact us at the email below.
            All data will be permanently purged within 7 days.
          </p>
        </Section>

        <Section title="Third-party sharing">
          <p>
            We do not sell, rent, or share your personal data with any third parties,
            except as strictly required to operate the service:
          </p>
          <ul>
            <li><strong>TikTok</strong> — we transmit your video, title, description, and hashtags
              to TikTok&rsquo;s API when publishing a scheduled post. This is the core function of the service.</li>
          </ul>
          <p>No other third parties receive your data.</p>
        </Section>

        <Section title="Cookies and tracking">
          <p>
            We use a single session cookie to keep you authenticated with our service.
            We do not use analytics cookies, advertising pixels, or any third-party tracking scripts.
          </p>
        </Section>

        <Section title="Your rights">
          <p>You have the right to:</p>
          <ul>
            <li>Access the data we hold about you</li>
            <li>Correct inaccurate data</li>
            <li>Request deletion of your data</li>
            <li>Disconnect any TikTok account at any time</li>
          </ul>
        </Section>

        <Section title="Contact">
          <p>
            For privacy-related questions or deletion requests, contact us at{' '}
            <a href="mailto:privacy@legendary-trio.me" className="text-link-blue hover:underline">
              privacy@legendary-trio.me
            </a>
            .
          </p>
        </Section>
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
