import type { Metadata } from 'next';
import Link from 'next/link';
import { List, PlainPage, Section } from '@/components/PlainPage';

export const metadata: Metadata = {
  title: 'Terms',
  description: 'The terms for using Cuecast.',
};

const UPDATED = 'November 28, 2026';
const CONTACT = 'https://github.com/Tolaj/cuecast/issues';

export default function TermsPage() {
  return (
    <PlainPage
      title="Terms"
      intro={
        <p>
          Plain terms for using cuecast.swapniljadhav.com, the Cuecast Chrome extension and
          cuecast-mcp. Last updated {UPDATED}.
        </p>
      }
    >
      <Section title="Using Cuecast">
        <p>
          Cuecast records your screen on your own computer and sends recordings you choose to share
          straight to the people who open your link. By using it you agree to these terms. If you do
          not agree, please do not use it.
        </p>
      </Section>
      <Section title="Your recordings">
        <p>
          Your recordings belong to you. They are stored in your browser, not on our servers, so we
          cannot restore them if they are deleted, if your browser clears them or if your device is
          lost. Keep your own copies of anything important.
        </p>
      </Section>
      <Section title="What you must not do">
        <List
          items={[
            'Record people, calls or content without the permission the law requires.',
            'Share anything unlawful, harmful, or that infringes someone else’s rights.',
            'Try to disrupt the service, get into other people’s accounts or links, or send automated traffic that overloads it.',
          ]}
        />
        <p>
          You are responsible for what you record and who you share it with, including anything an
          AI agent records at your request.
        </p>
      </Section>
      <Section title="Accounts and links">
        <p>
          Sharing needs a Google account. You can revoke a link or delete your account at any time.
          We may remove links or suspend accounts that break these terms.
        </p>
      </Section>
      <Section title="Availability">
        <p>
          A link plays only while the browser that holds the recording has Cuecast open, and some
          networks block direct connections. Cuecast is provided as it is, without promises that it
          will always be available or work for every purpose.
        </p>
      </Section>
      <Section title="Liability">
        <p>
          As far as the law allows, we are not liable for lost recordings, lost profits or other
          indirect losses arising from the use of Cuecast. Nothing here limits rights the law gives
          you that cannot be limited.
        </p>
      </Section>
      <Section title="Changes and contact">
        <p>
          We may update these terms; the date above shows the latest version. See also our{' '}
          <Link href="/privacy" className="font-medium underline underline-offset-4">
            privacy policy
          </Link>
          . Questions:{' '}
          <a href={CONTACT} className="font-medium underline underline-offset-4">
            open an issue on GitHub
          </a>
          .
        </p>
      </Section>
    </PlainPage>
  );
}
