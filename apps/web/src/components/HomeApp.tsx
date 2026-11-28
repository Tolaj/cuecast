'use client';

import { useEffect, useRef } from 'react';
import { useRecorder } from '@/lib/use-recorder';
import { AppShell } from './AppShell';
import { Library } from './Library';
import { RecorderPanel } from './RecorderPanel';
import { RecoveryNotice } from './RecoveryNotice';
import { AgentBanner } from './AgentPrompts';

export function HomeApp() {
  const recorder = useRecorder();
  const topRef = useRef<HTMLDivElement>(null);
  const live = recorder.state !== 'idle' && recorder.state !== 'starting';

  useEffect(() => {
    document.title = live
      ? '● Recording · Cuecast'
      : 'Cuecast · Record your screen. Keep it yours.';
  }, [live]);

  return (
    <AppShell recording={live}>
      <main
        id="main"
        tabIndex={-1}
        className="outline-none mx-auto max-w-[1180px] px-6 pb-28 pt-14 sm:pt-20"
        ref={topRef}
      >
        {!live && <RecoveryNotice />}
        {live ? (
          <>
            {recorder.agent && <AgentBanner agent={recorder.agent} />}
            <RecorderPanel recorder={recorder} />
          </>
        ) : (
          <section>
            <RecorderPanel recorder={recorder} />
          </section>
        )}
        <div
          className={live ? 'pointer-events-none opacity-50' : undefined}
          aria-hidden={live || undefined}
        >
          <Library onEmptyStart={() => topRef.current?.scrollIntoView({ behavior: 'smooth' })} />
        </div>
      </main>
    </AppShell>
  );
}
