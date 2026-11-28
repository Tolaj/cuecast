'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AppShell } from '../AppShell';
import { LandingHeader } from '../SiteHeader';
import { TryIt } from './TryIt';

const WHY = [
  {
    tag: '01  Chapters',
    title: 'Cut into steps as it records',
    body: 'The agent adds a marker whenever it moves on, so viewers jump straight to the part they need.',
  },
  {
    tag: '02  Private',
    title: 'Nothing is uploaded',
    body: 'Recordings stay in your browser. A link plays straight from your computer to the viewer over WebRTC.',
  },
  {
    tag: '03  Viewers',
    title: 'No account to watch',
    body: 'They open the link and press play. You can turn the link off whenever you like.',
  },
];

const SETUP = 'claude mcp add cuecast -- npx -y cuecast-mcp';

export function Landing() {
  const [copied, setCopied] = useState(false);
  return (
    <AppShell>
      <div className="border-b border-line bg-[radial-gradient(70%_60%_at_50%_0%,transparent,var(--bg)_75%),linear-gradient(rgb(0_0_0/0.05)_1px,transparent_1px),linear-gradient(90deg,rgb(0_0_0/0.05)_1px,transparent_1px)] bg-[size:100%_100%,64px_64px,64px_64px]">
        <div className="mx-auto max-w-[1248px] px-6">
          <LandingHeader />
        </div>
        <section
          id="try"
          className="mx-auto flex max-w-[1100px] flex-col items-center gap-[22px] px-6 pb-24 pt-20 text-center"
        >
          <div
            id="main"
            tabIndex={-1}
            className="flex flex-col items-center gap-[22px] outline-none"
          >
            <Link
              href="/settings#agents"
              className="group flex h-9 items-center gap-2.5 whitespace-nowrap rounded-full border border-line bg-surface py-1 pl-1 pr-3.5 text-[13px] font-medium sm:gap-3 sm:pr-4 sm:text-sm shadow-[0_1px_2px_rgb(0_0_0/0.04)] hover:border-ink"
            >
              <span className="rounded-full bg-ink px-2.5 py-1 font-mono text-[11.5px] font-semibold text-bg">
                MCP
              </span>
              Give your AI agent a screen recorder
              <span
                aria-hidden="true"
                className="text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-ink"
              >
                →
              </span>
            </Link>
            <h1 className="bg-gradient-to-b from-ink from-35% to-[#6b6b6b] bg-clip-text pb-1 text-[clamp(44px,6.6vw,88px)] font-bold leading-none tracking-[-0.055em] text-transparent">
              Your agent records
              <br />
              the demo.
            </h1>
            <p className="max-w-[600px] text-[19px] leading-relaxed text-muted">
              It records the screen, adds a chapter for every step and hands you a link. The video
              plays from your computer. Nothing is uploaded.
            </p>
          </div>
          <div className="mt-6 flex w-full justify-center">
            <TryIt />
          </div>
          <p className="text-[13px] text-faint">
            A replay of a real session. In your browser, Cuecast records your actual screen.
          </p>
        </section>
      </div>

      <section id="why" aria-label="Why Cuecast" className="mx-auto max-w-[1248px] px-6">
        <ul className="grid border-l border-line md:grid-cols-3">
          {WHY.map((w) => (
            <li key={w.tag} className="border-b border-r border-line px-8 pb-14 pt-12">
              <p className="whitespace-pre font-mono text-[12.5px] text-faint">{w.tag}</p>
              <h2 className="mb-2.5 mt-3.5 text-[22px] font-semibold tracking-[-0.02em]">
                {w.title}
              </h2>
              <p className="leading-relaxed text-muted">{w.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="setup-title"
        className="mx-auto flex max-w-[1248px] flex-col items-center gap-[22px] px-6 py-28 text-center"
      >
        <h2 id="setup-title" className="text-[44px] font-bold tracking-[-0.045em]">
          One line to set up.
        </h2>
        <div className="flex w-full max-w-[620px] items-center gap-3 rounded-xl border border-line bg-raised py-2 pl-[18px] pr-2">
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap text-left font-mono text-[13.5px]">
            <span className="text-faint" aria-hidden="true">
              ${' '}
            </span>
            {SETUP}
          </code>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(SETUP).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="h-[34px] rounded-lg bg-ink px-3.5 text-[13px] font-semibold text-bg hover:opacity-85"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <Link href="/library" className="text-sm text-muted hover:text-ink">
          Or record yourself in the browser →
        </Link>
      </section>
    </AppShell>
  );
}
