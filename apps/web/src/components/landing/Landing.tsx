'use client';

import Link from 'next/link';
import { AppShell } from '../AppShell';
import { Hero, LandingHeader } from '../SiteHeader';
import { DemoPanel } from './DemoPanel';
import { Faq } from './Faq';
import { PeerFlow } from './PeerFlow';

const TOOLS = [
  ['status', 'See what is connected'],
  ['start_recording', 'Begin a recording'],
  ['add_marker', 'Mark a chapter'],
  ['pause', 'Pause'],
  ['resume', 'Carry on'],
  ['stop_recording', 'Finish and save'],
  ['list_recordings', 'Browse your library'],
  ['get_recording', 'Look up one'],
  ['export_recording', 'Save as a file'],
  ['take_screenshot', 'Grab a still'],
  ['create_share_link', 'Get a link'],
  ['rename_recording', 'Rename'],
];

const STEPS = [
  {
    title: 'Ask',
    body: 'Tell your agent what to demo, in one sentence. Or press record yourself.',
  },
  {
    title: 'It records',
    body: 'A tab, a window or the whole screen, with a chapter for each step.',
  },
  {
    title: 'Send the demo',
    body: 'Share a link. It streams from your browser to theirs while Cuecast is open.',
  },
];

const cta = 'inline-flex h-12 items-center gap-2.5 rounded-full px-6 text-[15px] font-semibold';

export function Landing() {
  return (
    <AppShell>
      <Hero header={<LandingHeader />}>
        <div id="main" tabIndex={-1} className="pb-6 pt-14 outline-none">
          <p className="inline-block rounded-full border border-line px-4 py-2 font-mono text-[13px]">
            The recording tool for AI demos
          </p>
          <h1 className="mt-8 text-[clamp(44px,7.4vw,104px)] font-bold leading-[0.98] tracking-[-0.06em]">
            AI records the demo.
            <span className="block text-faint">0 bytes uploaded.</span>
          </h1>
          <div className="mt-8 flex flex-wrap items-end justify-between gap-8">
            <p className="max-w-[600px] text-xl leading-relaxed text-ink/85">
              Ask your agent to demo a feature. It records your screen, marks each step and gets you
              a link. The video goes straight from your browser to the viewer.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href="/settings#agents" className={`${cta} bg-ink text-bg hover:opacity-85`}>
                Connect your agent
              </Link>
              <Link href="/library" className={`${cta} border border-line hover:bg-raised`}>
                <span className="h-2.5 w-2.5 rounded-full bg-rec" aria-hidden="true" />
                Record it yourself
              </Link>
            </div>
          </div>
          <DemoPanel />
          <PeerFlow />
        </div>
      </Hero>

      <section
        id="agents"
        aria-labelledby="agents-title"
        className="mt-6 border-y border-line bg-raised/40"
      >
        <div className="mx-auto grid max-w-[1248px] grid-cols-[minmax(0,1fr)] gap-14 px-6 py-24 lg:grid-cols-[2fr_3fr]">
          <div className="flex flex-col gap-4">
            <h2 id="agents-title" className="text-5xl font-bold leading-[1.08] tracking-[-0.045em]">
              Your agent can hold the camera.
            </h2>
            <p className="text-[17px] leading-relaxed text-muted">
              Cuecast speaks MCP. Ask Claude Code, Claude Desktop or Cursor to record a walkthrough,
              mark each step and share it.
            </p>
            <pre
              tabIndex={0}
              className="on-black overflow-x-auto rounded-[10px] bg-bg px-4 py-3.5 font-mono text-[13px]"
            >
              claude mcp add cuecast -- npx -y cuecast-mcp
            </pre>
          </div>
          <ul className="grid content-start gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
            {TOOLS.map(([name, what]) => (
              <li key={name} className="bg-surface px-4.5 py-4">
                <p className="font-mono text-[13px] font-medium">cuecast_{name}</p>
                <p className="text-[13px] text-faint">{what}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section
        id="how"
        aria-label="How it works"
        className="mx-auto grid max-w-[1248px] gap-12 px-6 pt-24 md:grid-cols-3"
      >
        {STEPS.map((s, i) => (
          <div key={s.title} className="border-t-2 border-ink pt-6">
            <p className="text-[72px] font-bold leading-none tracking-[-0.05em]" aria-hidden="true">
              {i + 1}
            </p>
            <h2 className="mt-5 text-[22px] font-semibold">{s.title}</h2>
            <p className="mt-2 leading-relaxed text-muted">{s.body}</p>
          </div>
        ))}
      </section>

      <Faq />
    </AppShell>
  );
}
