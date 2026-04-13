import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service',
};

export default function TermsPage() {
  return (
    <div className="max-w-3xl mx-auto px-6 py-14">
      <div className="mb-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-text-helper mb-2">Legal</p>
        <h1 className="text-2xl font-semibold text-text-light">Terms of Service</h1>
        <p className="text-sm text-text-helper mt-1">Last updated: April 2026</p>
      </div>

      <div className="space-y-8">
        <Section title="Acceptance of Terms">
          <p>
            By accessing or using naebalus (&ldquo;the Service&rdquo;), you agree to be bound by these
            Terms of Service. If you do not agree, do not use the Service.
          </p>
        </Section>

        <Section title="Description of Service">
          <p>
            naebalus is a web-based platform that allows users to schedule video publications
            to TikTok. The Service acts as an intermediary and publishes content on your behalf
            using TikTok&rsquo;s official API.
          </p>
        </Section>

        <Section title="Eligibility">
          <p>
            You must be at least 18 years old and have a valid TikTok account to use this Service.
            By connecting your TikTok account, you represent that you have the authority to grant
            us access to publish on that account.
          </p>
        </Section>

        <Section title="Acceptable Use">
          <p>You agree not to use the Service to:</p>
          <ul>
            <li>Publish content that violates TikTok&rsquo;s Community Guidelines or Terms of Service</li>
            <li>Publish content that is illegal, defamatory, or infringes third-party intellectual property</li>
            <li>Attempt to circumvent TikTok&rsquo;s rate limits or automate actions beyond scheduling</li>
            <li>Resell or sublicense access to the Service without prior written agreement</li>
            <li>Probe, scan, or test the vulnerability of our systems</li>
          </ul>
        </Section>

        <Section title="Content Responsibility">
          <p>
            You are solely responsible for all videos, titles, descriptions, and hashtags you upload
            and schedule through the Service. We do not review content before publication.
            We reserve the right to suspend accounts that receive abuse reports or violate these Terms.
          </p>
        </Section>

        <Section title="Service Availability">
          <p>
            We strive for high availability but do not guarantee uninterrupted access.
            Scheduled posts may fail due to TikTok API outages, account token expiration,
            or content policy rejections by TikTok. We are not liable for missed publication windows.
          </p>
          <p>
            We reserve the right to modify, suspend, or discontinue the Service at any time
            with reasonable notice.
          </p>
        </Section>

        <Section title="Account Security">
          <p>
            You are responsible for maintaining the security of your account.
            If you suspect unauthorized access, disconnect your TikTok accounts immediately
            and contact us. We are not liable for losses resulting from unauthorized use
            of your account.
          </p>
        </Section>

        <Section title="Intellectual Property">
          <p>
            You retain all rights to the videos and content you upload.
            By uploading content, you grant us a limited, non-exclusive license to store
            and transmit the content solely for the purpose of providing the Service.
          </p>
          <p>
            The naebalus platform, its interface, and underlying code are our intellectual property
            and may not be copied or reproduced without permission.
          </p>
        </Section>

        <Section title="Disclaimer of Warranties">
          <p>
            The Service is provided &ldquo;as is&rdquo; without warranties of any kind, express or implied.
            We do not warrant that the Service will be error-free, secure, or continuously available.
          </p>
        </Section>

        <Section title="Limitation of Liability">
          <p>
            To the fullest extent permitted by law, naebalus shall not be liable for
            indirect, incidental, special, or consequential damages arising from your use
            of the Service, including failed or delayed publications.
          </p>
        </Section>

        <Section title="Governing Law">
          <p>
            These Terms are governed by applicable law. Any disputes shall be resolved
            through good-faith negotiation first. If unresolved, disputes shall be subject
            to binding arbitration.
          </p>
        </Section>

        <Section title="Changes to Terms">
          <p>
            We may update these Terms from time to time. Continued use of the Service after
            changes constitutes acceptance of the new Terms. We will notify users of material
            changes via email or an in-app notice.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Questions about these Terms? Contact us at{' '}
            <a href="mailto:legal@legendary-trio.me" className="text-link-blue hover:underline">
              legal@legendary-trio.me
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
