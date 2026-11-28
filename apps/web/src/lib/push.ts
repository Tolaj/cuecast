'use client';

import { pushSubscriptionSchema, type PushSubscriptionJson } from '@cuecast/protocol';

/** Web Push lets the server wake this tab when a viewer arrives, instead of the tab polling. */
export const pushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

export const notificationPermission = (): NotificationPermission | 'unsupported' =>
  pushSupported() ? Notification.permission : 'unsupported';

/**
 * Asks once, when the user shares something (a click, so the browser shows the prompt).
 * Returns true if notifications are allowed now.
 */
export async function askForViewerAlerts(): Promise<boolean> {
  if (!pushSupported()) return false;
  if (Notification.permission !== 'default') return Notification.permission === 'granted';
  return (await Notification.requestPermission()) === 'granted';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/** The push subscription for this server's key, or null (no permission, unsupported, failed). */
export async function subscribePush(vapidKey: string): Promise<PushSubscriptionJson | null> {
  if (!pushSupported() || Notification.permission !== 'granted') return null;
  const run = async () => {
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    const key = keyBytes(vapidKey);
    const current = sub?.options.applicationServerKey;
    if (sub && current && !sameBytes(new Uint8Array(current), key)) {
      // The server's key changed: the old subscription can't receive our pushes.
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const parsed = pushSubscriptionSchema.safeParse(sub.toJSON());
    return parsed.success ? parsed.data : null;
  };
  // Browsers without a push service (some Chromium builds) never answer; fall back to polling.
  return withTimeout(
    run().catch(() => null),
    8000,
  );
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Calls `fn` whenever the service worker relays a "viewer waiting" push. */
export function onViewerPush(fn: () => void): void {
  if (!pushSupported()) return;
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent<{ type?: string }>) => {
    if (e.data?.type === 'cuecast:viewer') fn();
  });
}
