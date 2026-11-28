'use client';

import { requestPersistentStorage } from '@cuecast/core';
import { useEffect, type ReactNode } from 'react';
import { startBridge } from '@/lib/bridge-client';
import { startSender } from '@/lib/sender';
import { installTestHooks } from '@/lib/test-hooks';
import { AgentPickerPrompt } from './AgentPrompts';
import { SharingIndicator, Toasts } from './Overlays';
import { SiteFooter } from './SiteFooter';

/**
 * Wraps the app pages (and the landing page). Any open Cuecast tab hosts "Keep sharing" links and
 * answers a paired agent, so both start here.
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
      {children}
      <SiteFooter />
      <SharingIndicator recording={recording} />
      <AgentPickerPrompt />
      <Toasts />
    </>
  );
}
