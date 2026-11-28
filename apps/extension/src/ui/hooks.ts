import { RecordingStore, type StoredRecording } from '@cuecast/core';
import type { Me } from '@cuecast/protocol';
import { useCallback, useEffect, useState } from 'react';
import { call, extStateSchema, type ExtState } from '../shared/messages';

/** Same origin as the offscreen document, so pages read the extension's recordings directly. */
export const store = new RecordingStore('cuecast');

const IDLE: ExtState = {
  recording: 'idle',
  elapsedMs: 0,
  markers: [],
  agent: null,
  bridge: 'unpaired',
  hostedLinks: 0,
};

/** Live recorder, bridge and sharing state, pushed by the offscreen document. */
export function useExtState(): ExtState {
  const [state, setState] = useState<ExtState>(IDLE);
  useEffect(() => {
    let alive = true;
    void call({ target: 'background', type: 'ensureOffscreen' })
      .then(() => call<ExtState>({ target: 'offscreen', type: 'state' }))
      .then((s) => alive && setState(s))
      .catch(() => {});
    const onMessage = (raw: unknown) => {
      const msg = raw as { target?: string; type?: string; state?: unknown };
      if (msg?.target !== 'ui' || msg.type !== 'state') return;
      const parsed = extStateSchema.safeParse(msg.state);
      if (parsed.success) setState(parsed.data);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      alive = false;
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, []);
  return state;
}

export function useAuth() {
  const [user, setUser] = useState<Me | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    const r = await call<{ user: Me | null }>({ target: 'background', type: 'auth.status' }).catch(
      () => ({
        user: null,
      }),
    );
    setUser(r.user);
  }, []);
  useEffect(() => void refresh(), [refresh]);
  return { user, setUser, refresh };
}

/** Recordings in the extension, refreshed when the recorder or library changes. */
export function useRecordings(deps: unknown[] = []): {
  loaded: boolean;
  recordings: StoredRecording[];
  reload: () => void;
} {
  const [recordings, setRecordings] = useState<StoredRecording[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void store.list().then((r) => {
      if (!alive) return;
      setRecordings(r);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
    // Callers pass whatever should trigger a reload.
  }, [tick, ...deps]);
  return { loaded, recordings, reload: () => setTick((t) => t + 1) };
}

export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

export function usePref(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [v, setV] = useState(() => {
    const raw = localStorage.getItem(`cuecast:pref:${key}`);
    return raw === null ? initial : raw === '1';
  });
  return [
    v,
    (next) => {
      localStorage.setItem(`cuecast:pref:${key}`, next ? '1' : '0');
      setV(next);
    },
  ];
}
