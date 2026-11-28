import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ViewerHeader } from '@/components/SiteHeader';

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What Cuecast stores, what it never stores, and how to delete it.',
};

// Keep this in step with the data models in apps/api/src/db/mongo.ts.
const UPDATED = 'November 28, 2026';
const CONTACT = 'https://github.com/Tolaj/cuecast/issues';

export default function PrivacyPage() {
  return (
    <>
      <ViewerHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-[720px] px-6 pb-28 pt-14 outline-none">
        <h1 className="text-[40px] font-semibold leading-[1.05] sm:text-[52px]">Privacy</h1>
        <p className="mt-5 text-[19px] leading-relaxed">
          Your videos stay on your computer. Cuecast never uploads or stores them on a server.
        </p>
        <p className="mt-2 text-sm text-muted">
          Applies to cuecast.swapniljadhav.com, the Cuecast Chrome extension and cuecast-mcp. Last
          updated {UPDATED}.
        </p>

        <Section title="What stays on your device">
          <List
            items={[
              'Your recordings, their thumbnails and chapter markers, in your browser or extension storage.',
              'A random device ID, your settings and any AI agent pairing code.',
            ]}
          />
          <p>You can record, replay and download without an account.</p>
        </Section>

        <Section title="What the server stores when you sign in to share">
          <List
            items={[
              'From Google: your account ID, email address, name and profile picture address.',
              'Sign-in sessions: a hashed token and your browser’s description. Removed after 30 days.',
              'For each share link: title, length, file size, format, a small thumbnail, link settings and its view count.',
              'For each view: the time, the number of bytes sent, whether it finished and the viewer’s country. Removed after 90 days.',
              'For each browser that shares: its device ID, when it was last online and its notification address. Removed after 90 days without use.',
            ]}
          />
        </Section>

        <Section title="Connecting a viewer to you">
          <p>
            Video travels directly between the sharer’s browser and the viewer’s browser. To set
            that up, both browsers exchange connection details through our server. These details
            include IP addresses. They are kept for about two hours, then deleted automatically.
          </p>
          <p>
            Because the connection is direct, the sharer and the viewer can learn each other’s IP
            address.
          </p>
          <p>Viewers do not need an account, and we set no cookies for them.</p>
        </Section>

        <Section title="Cookies">
          <p>
            Two cookies keep you signed in. There are no advertising or analytics cookies, and no
            tracking.
          </p>
        </Section>

        <Section title="Services we rely on">
          <List
            items={[
              'Vercel hosts the website and may log requests, including IP addresses.',
              'MongoDB Atlas stores the data listed above.',
              'Google provides sign-in.',
              'Google’s connection servers (STUN), or a Cloudflare relay where configured, help browsers find each other. A relay passes encrypted video through without storing it.',
              'Your browser maker’s notification service delivers the “someone is watching” message.',
            ]}
          />
          <p>We do not sell your data or use it for advertising.</p>
        </Section>

        <Section title="The Chrome extension">
          <p>
            The extension captures your screen, a tab, a window or your microphone only when you
            start a recording, or when an AI agent you paired asks and Chrome allows it. Recordings
            are stored in the extension. It keeps your sign-in token in Chrome’s storage.
          </p>
          <p>
            Its use of information follows the Chrome Web Store User Data Policy, including the
            Limited Use requirements.
          </p>
        </Section>

        <Section title="AI agents">
          <p>
            cuecast-mcp talks to your browser only on your own computer. An agent you pair can start
            recordings, export files and create share links. What the agent then does with exported
            files depends on that agent’s own privacy terms.
          </p>
        </Section>

        <Section title="Deleting your data">
          <List
            items={[
              'Delete a recording from your library to remove it from your device.',
              'Delete a link from the dashboard to remove it and its view history.',
              'Expired links are removed 30 days after they expire.',
              'Settings, then Delete account, removes your account and everything stored with it.',
            ]}
          />
        </Section>

        <Section title="Contact">
          <p>
            Questions or requests:{' '}
            <a href={CONTACT} className="font-medium underline underline-offset-4">
              open an issue on GitHub
            </a>
            . Changes to this policy will appear on this page with a new date.
          </p>
        </Section>
      </main>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10 border-t border-line pt-8">
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-muted">{children}</div>
    </section>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-2 pl-5 marker:text-faint">
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  );
}
