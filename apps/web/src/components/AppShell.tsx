'use client';

import { requestPersistentStorage } from '@cuecast/core';
import { useEffect, type ReactNode } from 'react';
import { startBridge } from '@/lib/bridge-client';
import { startSender } from '@/lib/sender';
import { installTestHooks } from '@/lib/test-hooks';
import { AgentPickerPrompt } from './AgentPrompts';
import { AppHeader } from './AppHeader';
import { SharingIndicator, Toasts } from './Overlays';

/**
 * Wraps every signed-in-capable page. Any open Cuecast tab hosts "Keep sharing" links, so the
 * sender starts here rather than on the home page only.
 */
export function AppShell({
  children,
  recording = false,
}: {
  children: ReactNode;
  recording?: boolean;
}) {
  useEffect(() => {
    // Ask once up front so recordings survive low-disk eviction.
    void requestPersistentStorage();
    startSender();
    startBridge();
    installTestHooks();
  }, []);

  return (
    <>
      <AppHeader />
      {children}
      <SharingIndicator recording={recording} />
      <AgentPickerPrompt />
      <Toasts />
    </>
  );
}
