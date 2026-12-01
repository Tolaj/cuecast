'use client';

import { requestPersistentStorage } from '@cuecast/core';
import { useEffect, type ReactNode } from 'react';
import { startBridge } from '@/lib/bridge-client';
import { startSender } from '@/lib/sender';
import { installTestHooks } from '@/lib/test-hooks';
import { useRecorder } from '@/lib/use-recorder';
import { AgentPickerPrompt } from './AgentPrompts';
import { MiniRecorder } from './MiniRecorder';
import { SharingIndicator, Toasts } from './Overlays';
import { SiteFooter } from './SiteFooter';

/**
 * Wraps the app pages (and the landing page). Any open Cuecast tab hosts "Keep sharing" links and
 * answers a paired agent, so both start here.
 */
export function AppShell({
  children,
  recording = false,
  footer = true,
}: {
  children: ReactNode;
  recording?: boolean;
  /** The website's footer. The app pages have none. */
  footer?: boolean;
}) {
  // A recording keeps going when you move to another page, so every page guards against leaving.
  const { state } = useRecorder();
  const live = recording || state === 'recording' || state === 'paused';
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
      {footer && <SiteFooter />}
      <SharingIndicator recording={live} />
      <MiniRecorder />
      <AgentPickerPrompt />
      <Toasts />
    </>
  );
}
