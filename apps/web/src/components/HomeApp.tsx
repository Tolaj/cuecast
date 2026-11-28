'use client';

import { useEffect, useRef } from 'react';
import { useRecorder } from '@/lib/use-recorder';
import { AppShell } from './AppShell';
import { Library } from './Library';
import { RecorderPanel } from './RecorderPanel';
import { RecoveryNotice } from './RecoveryNotice';
import { AgentBanner } from './AgentPrompts';
import { HowLinksWork, StorageCard } from './SidePanels';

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
        className="outline-none mx-auto max-w-[1120px] px-6 pb-28 pt-10"
        ref={topRef}
      >
        {!live && <RecoveryNotice />}
        {live ? (
          <>
            {recorder.agent && <AgentBanner agent={recorder.agent} />}
            <RecorderPanel recorder={recorder} />
          </>
        ) : (
          <section className="grid gap-6 lg:grid-cols-[1fr_320px]">
            <RecorderPanel recorder={recorder} />
            <aside className="flex flex-col gap-4">
              <StorageCard />
              <HowLinksWork />
            </aside>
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
