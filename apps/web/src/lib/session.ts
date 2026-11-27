'use client';

import type { Me } from '@cuecast/protocol';
import { useSyncExternalStore } from 'react';
import { ApiError, api } from './api';

export type Session =
  | { status: 'loading'; user: null }
  | { status: 'signed-out'; user: null }
  | { status: 'signed-in'; user: Me };

let session: Session = { status: 'loading', user: null };
const listeners = new Set<() => void>();
const LOADING: Session = { status: 'loading', user: null };
let loadStarted = false;

function set(next: Session): void {
  session = next;
  for (const l of listeners) l();
}

export function getSession(): Session {
  return session;
}

export async function loadSession(): Promise<Session> {
  try {
    set({ status: 'signed-in', user: await api<Me>('/me') });
  } catch (e) {
    if (!(e instanceof ApiError) || e.status === 401) set({ status: 'signed-out', user: null });
    // Other failures (API down) leave the current state; recording works regardless.
    else if (session.status === 'loading') set({ status: 'signed-out', user: null });
  }
  return session;
}

/** `credential` is the ID token from Google Identity Services. */
export async function signInWithGoogle(credential: string): Promise<void> {
  const { user } = await api<{ user: Me }>('/auth/google', {
    method: 'POST',
    json: { credential },
  });
  set({ status: 'signed-in', user });
}

/** Dev/test builds only (NEXT_PUBLIC_TEST_LOGIN=1); the API refuses it in production. */
export async function signInForTesting(email: string, name?: string): Promise<void> {
  const { user } = await api<{ user: Me }>('/auth/test-login', {
    method: 'POST',
    json: { email, name },
  });
  set({ status: 'signed-in', user });
}

export async function signOut(): Promise<void> {
  await api('/auth/logout', { method: 'POST' }).catch(() => {});
  set({ status: 'signed-out', user: null });
}

export async function deleteAccount(): Promise<void> {
  await api('/me', { method: 'DELETE' });
  set({ status: 'signed-out', user: null });
}

export function useSession(): Session {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      if (!loadStarted) {
        loadStarted = true;
        void loadSession();
      }
      return () => listeners.delete(cb);
    },
    () => session,
    () => LOADING,
  );
}

export function subscribeSession(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
