'use client';

import { requestPersistentStorage } from '@cuecast/core';
import { useEffect, useRef } from 'react';
import { useRecorder } from '@/lib/use-recorder';
import { AppHeader } from './AppHeader';
import { Library } from './Library';
import { SharingIndicator, Toasts } from './Overlays';
import { RecorderPanel } from './RecorderPanel';
import { HowLinksWork, StorageCard } from './SidePanels';
import { installTestHooks } from '@/lib/test-hooks';

export function HomeApp() {
  const recorder = useRecorder();
  const topRef = useRef<HTMLDivElement>(null);
  const live = recorder.state !== 'idle';

  useEffect(() => {
    // Ask once up front so recordings survive low-disk eviction.
    void requestPersistentStorage();
    installTestHooks();
  }, []);

  useEffect(() => {
    document.title = live
      ? '● Recording · Cuecast'
      : 'Cuecast · Record your screen. Keep it yours.';
  }, [live]);

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-[1120px] px-6 pb-28 pt-10" ref={topRef}>
        {live ? (
          <RecorderPanel recorder={recorder} />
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
      <SharingIndicator recording={live} />
      <Toasts />
    </>
  );
}
