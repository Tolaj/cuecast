'use client';

import { Logo, cx } from '@cuecast/ui';
import { useEffect, useState } from 'react';

const ASKS = [
  {
    label: 'Feature demo',
    prompt: 'demo the new signup flow and share it',
    marks: ['Open the signup page', 'Fill in the form', 'Confirm the email'],
  },
  {
    label: 'Bug repro',
    prompt: 'record the checkout bug so I can send it',
    marks: ['Add to cart', 'Click Pay', 'The error appears'],
  },
  {
    label: 'Release walkthrough',
    prompt: 'walk through what changed in this release',
    marks: ['New dashboard', 'Faster search', 'Settings'],
  },
];

/** When each step of the replay appears, in ms after Run. */
const MARK_AT = [400, 2000, 3600];
const STOP_AT = 5200;
const LINK_AT = 6200;
/** One real second of the replay stands for 20 seconds of recording. */
const SPEED = 20;

const clock = (ms: number) => {
  const s = Math.floor((ms * SPEED) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** A replay of an agent recording a demo through Cuecast's MCP tools. */
export function TryIt() {
  const [ask, setAsk] = useState(0);
  const [started, setStarted] = useState<number | null>(null);
  const [now, setNow] = useState(0);

  // Plays once on its own, so the panel is alive when the page opens.
  useEffect(() => {
    const t = setTimeout(() => {
      setStarted(Date.now());
      setNow(Date.now());
    }, 800);
    return () => clearTimeout(t);
  }, []);

  const ms = started === null ? 0 : Math.max(0, now - started);
  const running = started !== null && ms < LINK_AT;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, [running]);

  const a = ASKS[ask]!;
  const steps: [number, string, string][] = [
    [0, 'cuecast_start_recording', 'recording this tab'],
    ...MARK_AT.map((t, i): [number, string, string] => [
      t,
      'cuecast_add_marker',
      `"${a.marks[i]}"`,
    ]),
    [STOP_AT, 'cuecast_stop_recording', 'saved on your computer'],
    [LINK_AT, 'cuecast_create_share_link', 'link ready'],
  ];
  const on = started !== null;
  const recording = on && ms < STOP_AT;
  const done = on && ms >= LINK_AT;
  const state = recording ? 'Recording' : done ? 'Shared' : on ? 'Saved' : 'Ready';

  const run = () => {
    setStarted(Date.now());
    setNow(Date.now());
  };

  return (
    <div className="w-full max-w-[1040px] rounded-[18px] bg-gradient-to-b from-[#3a3a3a] to-[#0a0a0a] p-px text-left shadow-[0_40px_90px_-30px_rgb(0_0_0/0.45)]">
      <div className="on-black overflow-hidden rounded-[17px] bg-surface">
        <div className="flex flex-wrap items-center gap-2.5 border-b border-line p-3">
          <p className="flex h-[42px] min-w-0 flex-[1_1_320px] items-center gap-2.5 rounded-[10px] border border-line bg-bg px-3.5 font-mono text-[13.5px]">
            <span className="text-faint" aria-hidden="true">
              &gt;
            </span>
            <span className="truncate">{a.prompt}</span>
          </p>
          <button
            type="button"
            onClick={run}
            className="h-[42px] rounded-[10px] bg-ink px-[18px] text-sm font-semibold text-bg hover:opacity-85"
          >
            {on ? 'Run again' : 'Run'}
          </button>
        </div>
        <div
          role="group"
          aria-label="Example requests"
          className="flex flex-wrap gap-1.5 border-b border-line px-3 py-2.5"
        >
          {ASKS.map((x, i) => (
            <button
              key={x.label}
              type="button"
              aria-pressed={ask === i}
              onClick={() => {
                setAsk(i);
                run();
              }}
              className={cx(
                'h-[30px] rounded-full border px-3 text-[12.5px]',
                ask === i ? 'border-ink text-ink' : 'border-line text-muted hover:text-ink',
              )}
            >
              {x.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap">
          <div
            aria-live="polite"
            className="min-h-[300px] min-w-0 flex-[1_1_400px] px-[22px] py-5 font-mono text-[13px] leading-loose"
          >
            <p className="mb-1.5 font-sans text-[12.5px] text-faint">Agent</p>
            {!on && <p className="text-faint">Press Run to watch an agent use Cuecast.</p>}
            {on &&
              steps
                .filter(([t]) => ms >= t)
                .map(([t, tool, note]) => (
                  <p key={`${ask}-${t}`} className="cc-step flex flex-wrap gap-x-3.5">
                    <span className="text-ok">{tool}</span>
                    <span className="text-muted">{note}</span>
                  </p>
                ))}
          </div>
          <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-4 border-t border-line px-[22px] py-5 md:border-l md:border-t-0">
            <div className="flex items-center gap-2.5">
              <Logo height={16} className="opacity-80" />
              <span
                className={cx(
                  'ml-auto flex items-center gap-2 text-[13px] font-semibold',
                  recording ? 'text-rec' : done ? 'text-ok' : 'text-faint',
                )}
              >
                <span
                  className={cx(
                    'h-2 w-2 rounded-full bg-current',
                    recording && 'animate-rec-pulse',
                  )}
                  aria-hidden="true"
                />
                {state}
              </span>
            </div>
            <p className="font-mono text-[56px] font-medium leading-none tracking-[-0.05em] tabular-nums">
              {clock(Math.min(ms, STOP_AT))}
            </p>
            <ol aria-label="Chapters">
              {on &&
                MARK_AT.filter((t) => ms >= t).map((t, i) => (
                  <li
                    key={`${ask}-${t}`}
                    className="cc-step flex gap-3.5 border-t border-line py-2.5 text-sm"
                  >
                    <span className="w-9 font-mono text-[12.5px] text-faint">{clock(t)}</span>
                    {a.marks[i]}
                  </li>
                ))}
            </ol>
            {done && (
              <p className="cc-step mt-auto flex items-center gap-2.5 rounded-[10px] border border-line bg-bg py-2 pl-3.5 pr-2">
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">
                  cuecast.swapniljadhav.com/v/BemBndnW9mDe3Plj
                </span>
                <span className="rounded-lg bg-ink px-3 py-1.5 text-[12.5px] font-semibold text-bg">
                  Link ready
                </span>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
