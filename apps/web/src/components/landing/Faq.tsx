'use client';

import { useState } from 'react';

const QUESTIONS = [
  {
    q: 'Which agents work?',
    a: 'Claude Code, Claude Desktop, Cursor and other MCP clients. Your browser may ask you to choose what to share.',
  },
  {
    q: 'Does the link work if my computer is off?',
    a: 'No. The video lives on your computer, so Cuecast has to be open there. Viewers wait on the page until you are back.',
  },
  { q: 'Do viewers need an account?', a: 'No. They open the link and watch.' },
  {
    q: 'What does the server store?',
    a: 'For links you share: the title, length, a small thumbnail and view counts. Never the video.',
  },
  {
    q: 'Will it connect on every network?',
    a: 'Most. Some strict office or mobile networks can block a direct connection.',
  },
];

export function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <section id="faq" aria-labelledby="faq-title" className="mx-auto max-w-[800px] px-6 py-24">
      <h2 id="faq-title" className="mb-6 text-4xl font-bold">
        Fair questions
      </h2>
      {QUESTIONS.map((item, i) => (
        <div key={item.q} className="border-b border-line">
          <button
            type="button"
            aria-expanded={open === i}
            onClick={() => setOpen(open === i ? -1 : i)}
            className="flex w-full justify-between gap-4 py-5 text-left text-[17px] font-medium"
          >
            <span>{item.q}</span>
            <span aria-hidden="true">{open === i ? '−' : '+'}</span>
          </button>
          {open === i && <p className="mb-5 leading-relaxed text-muted">{item.a}</p>}
        </div>
      ))}
    </section>
  );
}
