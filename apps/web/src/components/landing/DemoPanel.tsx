'use client';

import { PlayIcon, cx } from '@cuecast/ui';
import { useState } from 'react';

const DEMOS = [
  {
    label: 'Feature demo',
    prompt: 'demo the new signup flow and share it',
    video: 'Signup flow demo',
    length: '2:14',
    chapters: [
      ['0:00', 'Open the signup page'],
      ['0:27', 'Fill in the form'],
      ['1:08', 'Confirm the email'],
    ],
    lines: [
      ['cuecast_start_recording', 'recording this tab'],
      ['cuecast_add_marker', '"Open the signup page"'],
      ['cuecast_add_marker', '"Fill in the form"'],
      ['cuecast_stop_recording', 'saved on your computer'],
      ['cuecast_create_share_link', 'link ready'],
    ],
  },
  {
    label: 'Bug repro',
    prompt: 'show me the checkout bug as a video',
    video: 'Checkout bug repro',
    length: '0:48',
    chapters: [
      ['0:00', 'Add to cart'],
      ['0:19', 'Click Pay'],
      ['0:31', 'The error appears'],
    ],
    lines: [
      ['cuecast_start_recording', 'recording this tab'],
      ['cuecast_add_marker', '"Click Pay"'],
      ['cuecast_take_screenshot', 'error captured'],
      ['cuecast_stop_recording', 'saved on your computer'],
      ['cuecast_export_recording', 'checkout-bug.mp4'],
    ],
  },
  {
    label: 'Release walkthrough',
    prompt: 'walk through what changed in this release',
    video: 'Release walkthrough',
    length: '1:05',
    chapters: [
      ['0:00', 'New dashboard'],
      ['0:24', 'Faster search'],
      ['0:47', 'Settings'],
    ],
    lines: [
      ['cuecast_start_recording', 'recording this tab'],
      ['cuecast_add_marker', '"New dashboard"'],
      ['cuecast_add_marker', '"Faster search"'],
      ['cuecast_stop_recording', 'saved on your computer'],
      ['cuecast_create_share_link', 'link ready'],
    ],
  },
];

/** An illustration: what you ask an agent, the tools it calls, and the demo you get back. */
export function DemoPanel() {
  const [tab, setTab] = useState(0);
  const demo = DEMOS[tab]!;
  return (
    <section
      id="demo"
      aria-label="Example AI demos"
      className="mt-12 scroll-mt-6 overflow-hidden rounded-[18px] border border-line bg-surface"
    >
      <div
        role="group"
        aria-label="Example requests"
        className="flex flex-wrap gap-1 border-b border-line p-2.5"
      >
        {DEMOS.map((d, i) => (
          <button
            key={d.label}
            type="button"
            aria-pressed={tab === i}
            onClick={() => setTab(i)}
            className={cx(
              'h-9 rounded-lg px-3.5 text-[13px] font-semibold',
              tab === i ? 'bg-ink text-bg' : 'text-muted hover:text-ink',
            )}
          >
            {d.label}
          </button>
        ))}
      </div>
      <div className="grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 px-6 pb-7 pt-6 font-mono text-[13px] leading-loose">
          <p className="mb-2 font-sans text-faint">You ask your agent</p>
          <p className="mb-3">&gt; {demo.prompt}</p>
          <ul>
            {demo.lines.map(([tool, result], i) => (
              <li key={i} className="flex flex-wrap gap-x-4 text-muted">
                <span className="w-60 shrink-0 text-ok">{tool}</span>
                <span>{result}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-3.5 border-t border-line px-6 pb-7 pt-6 lg:border-l lg:border-t-0">
          <p className="text-[13px] text-faint">You get the demo</p>
          <div className="grid aspect-video place-items-center rounded-[10px] border border-line bg-raised">
            <span
              className="grid h-13 w-13 place-items-center rounded-full bg-ink text-bg"
              aria-hidden="true"
            >
              <PlayIcon width={18} height={18} fill="currentColor" />
            </span>
          </div>
          <p className="flex justify-between gap-3">
            <span className="font-semibold">{demo.video}</span>
            <span className="font-mono text-[13px] text-muted">{demo.length}</span>
          </p>
          <ol>
            {demo.chapters.map(([at, label]) => (
              <li key={at} className="flex gap-3.5 border-t border-line py-3 text-sm">
                <span className="font-mono text-[13px] text-faint">{at}</span>
                {label}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
