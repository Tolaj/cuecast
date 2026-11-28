'use client';

import { cx } from '@cuecast/ui';
import { useEffect, useState } from 'react';

const STEPS = [
  { title: 'Link opened', body: 'The viewer asks our server for your recording.' },
  { title: 'You are woken', body: 'The server notifies your browser that someone is waiting.' },
  { title: 'Offer', body: 'Your browser sends how to reach it, using addresses found with STUN.' },
  { title: 'Answer', body: 'Their browser replies with its own connection details.' },
  { title: 'Connected', body: 'The video streams directly between the two browsers.' },
];

/** What each step lights up. `back` runs the dashes against the direction the path was drawn. */
const PLAN: {
  left?: string;
  right?: string;
  direct?: string;
  leftBack?: boolean;
  rightBack?: boolean;
}[] = [
  { right: 'I want to watch', rightBack: true },
  { left: 'someone is waiting', leftBack: true },
  { left: 'offer', right: 'offer' },
  { left: 'answer', right: 'answer', leftBack: true, rightBack: true },
  { direct: 'your video, encrypted' },
];

function Edge({ d, on, back, thick }: { d: string; on: boolean; back?: boolean; thick?: boolean }) {
  return (
    <path
      d={d}
      fill="none"
      stroke={on ? '#ffffff' : '#333333'}
      strokeWidth={on ? (thick ? 5 : 2.5) : 1.5}
      strokeDasharray={on ? (thick ? '14 8' : '6 5') : '3 7'}
      style={
        on
          ? {
              animation: `cc-flow ${thick ? '0.9s' : '1.2s'} linear infinite ${back ? 'reverse' : 'normal'}`,
            }
          : undefined
      }
    />
  );
}

function Node(props: {
  x: number;
  y: number;
  w: number;
  h: number;
  on: boolean;
  title: string;
  note: string;
}) {
  const cx_ = props.x + props.w / 2;
  return (
    <>
      <rect
        x={props.x}
        y={props.y}
        width={props.w}
        height={props.h}
        rx="14"
        fill="#0a0a0a"
        stroke={props.on ? '#ffffff' : '#333333'}
        strokeWidth="1.5"
      />
      <text
        x={cx_}
        y={props.y + props.h / 2 - 6}
        textAnchor="middle"
        fill="#ffffff"
        fontSize="19"
        fontWeight="600"
      >
        {props.title}
      </text>
      <text x={cx_} y={props.y + props.h / 2 + 20} textAnchor="middle" fill="#a3a3a3" fontSize="13">
        {props.note}
      </text>
    </>
  );
}

const DIAGRAM_LABEL =
  "Your browser and the viewer's browser exchange connection details through the Cuecast server, then the video streams directly between them";

interface DiagramProps {
  step: number;
  plan: (typeof PLAN)[number];
}

function WideDiagram({ step, plan }: DiagramProps) {
  return (
    <svg
      viewBox="0 0 1200 410"
      role="img"
      aria-label={DIAGRAM_LABEL}
      className="hidden h-auto w-full lg:block"
    >
      <Edge d="M200 280 L500 112" on={!!plan.left} back={!!plan.leftBack} />
      <Edge d="M700 112 L1000 280" on={!!plan.right} back={!!plan.rightBack} />
      <Edge d="M324 336 L876 336" on={!!plan.direct} thick />
      <Node
        x={480}
        y={16}
        w={240}
        h={96}
        on={step < 4}
        title="Cuecast server"
        note="Introduces, nothing more"
      />
      <Node
        x={24}
        y={280}
        w={300}
        h={112}
        on={step !== 0}
        title="Your browser"
        note="Keeps the video"
      />
      <Node
        x={876}
        y={280}
        w={300}
        h={112}
        on={step !== 1}
        title="Their browser"
        note="Nothing to install"
      />
      <g fill="#ffffff" fontSize="15" className="font-mono">
        <text x="322" y="180" textAnchor="end">
          {plan.left}
        </text>
        <text x="878" y="180">
          {plan.right}
        </text>
        <text x="600" y="314" textAnchor="middle">
          {plan.direct}
        </text>
      </g>
      <text x="600" y="372" textAnchor="middle" fill="#8f8f8f" fontSize="13">
        {plan.direct ? 'The server is no longer involved' : 'Not connected yet'}
      </text>
    </svg>
  );
}

function NarrowDiagram({ step, plan }: DiagramProps) {
  return (
    <svg
      viewBox="0 0 360 340"
      role="img"
      aria-label={DIAGRAM_LABEL}
      className="mx-auto block h-auto w-full max-w-[440px] lg:hidden"
    >
      <Edge d="M70 220 L130 88" on={!!plan.left} back={!!plan.leftBack} />
      <Edge d="M230 88 L290 220" on={!!plan.right} back={!!plan.rightBack} />
      <Edge d="M75 296 L75 316 L285 316 L285 296" on={!!plan.direct} thick />
      <Node
        x={72}
        y={4}
        w={216}
        h={84}
        on={step < 4}
        title="Cuecast server"
        note="Introduces, nothing more"
      />
      <Node
        x={2}
        y={220}
        w={158}
        h={76}
        on={step !== 0}
        title="Your browser"
        note="Keeps the video"
      />
      <Node
        x={200}
        y={220}
        w={158}
        h={76}
        on={step !== 1}
        title="Their browser"
        note="Nothing to install"
      />
      <text x="180" y="180" textAnchor="middle" fill="#ffffff" fontSize="11" className="font-mono">
        {plan.direct ?? plan.left ?? plan.right}
      </text>
      <text x="180" y="336" textAnchor="middle" fill="#8f8f8f" fontSize="12">
        {plan.direct ? 'The server is no longer involved' : 'Not connected yet'}
      </text>
    </svg>
  );
}

export function PeerFlow() {
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(false);

  // Only start moving for people who haven't asked for less motion.
  useEffect(() => {
    setAuto(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => setStep((s) => (s + 1) % STEPS.length), 2800);
    return () => clearInterval(id);
  }, [auto]);

  const plan = PLAN[step]!;
  return (
    <section
      aria-labelledby="p2p-title"
      className="mt-12 flex flex-col gap-7 border-t border-line pt-14"
    >
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <h2 id="p2p-title" className="text-4xl font-bold">
            Browser to browser
          </h2>
          <p className="mt-2.5 max-w-xl leading-relaxed text-muted">
            A WebRTC connection in five steps. Our server only introduces the two browsers and never
            receives the video.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAuto((a) => !a)}
          className="h-9 rounded-full border border-line px-4 text-[13px] font-semibold hover:bg-raised"
        >
          {auto ? 'Pause' : 'Play'}
        </button>
      </div>

      <WideDiagram step={step} plan={plan} />
      <NarrowDiagram step={step} plan={plan} />

      <ol className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex">
            <button
              type="button"
              aria-pressed={step === i}
              onClick={() => {
                setStep(i);
                setAuto(false);
              }}
              className={cx(
                'flex w-full flex-col items-start gap-1.5 rounded-xl border p-4 text-left',
                step === i ? 'border-ink bg-raised' : 'border-line',
              )}
            >
              <span className="font-mono text-xs text-faint">0{i + 1}</span>
              <span className="text-[15px] font-semibold">{s.title}</span>
              <span className="text-[13px] leading-relaxed text-muted">{s.body}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
