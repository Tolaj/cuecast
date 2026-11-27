'use client';

import { blobToBase64 } from '@cuecast/core';
import {
  BRIDGE_DEFAULT_PORT,
  bridgeMethods,
  bridgeServerMessageSchema,
  pairingTokenSchema,
  type BridgeErrorCode,
  type BridgeMethod,
  type BridgeRequest,
  type BridgeResult,
  type RecordingSummary,
} from '@cuecast/protocol';
import { useSyncExternalStore } from 'react';
import { refreshLibrary, store } from './library';
import {
  RecordingError,
  addMarker,
  elapsedMs,
  getRecordingSnapshot,
  pauseRecording,
  resumeRecording,
  screenshot,
  startForAgent,
  stopRecording,
} from './recording';
import { linkForRecording, onLibraryChanged, shareRecording, updateLink } from './sender';
import { getSession } from './session';

/**
 * Connects this browser to the local `cuecast-mcp` bridge on 127.0.0.1 after the human pastes the
 * pairing code. The bridge only sends requests; this tab carries them out with the same recorder and
 * library the page uses. One tab per browser connects (Web Locks), like the share sender.
 */

const STORAGE_KEY = 'cuecast:bridge';
const RETRY_MS = 3000;
const CLIENT_VERSION = '0.1.0';

export interface Pairing {
  token: string;
  port: number;
}

export type BridgeStatus = 'unpaired' | 'connecting' | 'connected' | 'unreachable' | 'bad-token';

interface Snapshot {
  status: BridgeStatus;
  pairing: Pairing | null;
  leader: boolean;
}

let snap: Snapshot = { status: 'unpaired', pairing: null, leader: false };
const listeners = new Set<() => void>();
const SERVER: Snapshot = snap;

function set(patch: Partial<Snapshot>): void {
  snap = { ...snap, ...patch };
  for (const l of listeners) l();
}

function readPairing(): Pairing | null {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Pairing> | null;
    if (!raw || !pairingTokenSchema.safeParse(raw.token).success) return null;
    const port = Number(raw.port);
    return {
      token: raw.token as string,
      port: Number.isInteger(port) && port > 1023 && port < 65536 ? port : BRIDGE_DEFAULT_PORT,
    };
  } catch {
    return null;
  }
}

let ws: WebSocket | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;

function connect(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const pairing = snap.pairing;
  if (!pairing || !snap.leader || (ws && ws.readyState <= 1)) return;

  set({
    status:
      snap.status === 'connected'
        ? 'connecting'
        : snap.status === 'unpaired'
          ? 'connecting'
          : snap.status,
  });
  const sock = new WebSocket(`ws://127.0.0.1:${pairing.port}`);
  ws = sock;
  let welcomed = false;
  let badToken = false;

  sock.onopen = () =>
    sock.send(
      JSON.stringify({
        type: 'hello',
        token: pairing.token,
        client: 'web',
        version: CLIENT_VERSION,
      }),
    );
  sock.onmessage = (ev) => {
    let json: unknown;
    try {
      json = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    const parsed = bridgeServerMessageSchema.safeParse(json);
    if (!parsed.success) return;
    const msg = parsed.data;
    if (msg.type === 'welcome') {
      welcomed = true;
      set({ status: 'connected' });
    } else if (msg.type === 'bye') {
      if (msg.reason === 'bad-token') badToken = true;
    } else if (msg.type === 'request') {
      void handle(sock, msg);
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    if (badToken) return set({ status: 'bad-token' });
    // Not running yet, or the agent closed: keep trying quietly while paired.
    set({ status: welcomed ? 'connecting' : 'unreachable' });
    if (snap.pairing) retryTimer = setTimeout(connect, RETRY_MS);
  };
}

function disconnect(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const sock = ws;
  ws = null;
  sock?.close();
}

/** Saves the pairing code and connects. Throws on a malformed code. */
export function pair(code: string, port = BRIDGE_DEFAULT_PORT): void {
  const token = code.trim();
  if (!pairingTokenSchema.safeParse(token).success) {
    throw new Error('That doesn’t look like a Cuecast pairing code. It starts with cc_pair_.');
  }
  const pairing = { token, port };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(pairing));
  disconnect();
  set({ pairing, status: 'connecting' });
  connect();
}

export function unpair(): void {
  localStorage.removeItem(STORAGE_KEY);
  disconnect();
  set({ pairing: null, status: 'unpaired' });
}

export function startBridge(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  const pairing = readPairing();
  set({ pairing, status: pairing ? 'connecting' : 'unpaired' });

  const becomeLeader = () => {
    set({ leader: true });
    connect();
  };
  if (navigator.locks?.request) {
    void navigator.locks.request('cuecast-bridge', () => {
      becomeLeader();
      return new Promise<void>(() => {});
    });
  } else {
    becomeLeader();
  }
  // Pairing in another tab updates this one.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    const next = readPairing();
    disconnect();
    set({ pairing: next, status: next ? 'connecting' : 'unpaired' });
    connect();
  });
}

export function useBridge(): Snapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      startBridge();
      return () => listeners.delete(cb);
    },
    () => snap,
    () => SERVER,
  );
}

// ---------- Request handling ----------

class HandlerError extends Error {
  constructor(
    readonly code: BridgeErrorCode,
    message: string,
  ) {
    super(message);
  }
}

async function summary(id: string): Promise<RecordingSummary> {
  const r = await store.get(id);
  if (!r) throw new HandlerError('not-found', `No recording with id "${id}".`);
  const link = linkForRecording(id);
  return {
    recordingId: r.id,
    title: r.name,
    createdAt: new Date(r.createdAt).toISOString(),
    durationMs: r.durationMs,
    sizeBytes: r.size,
    mime: r.mime,
    markers: r.markers,
    shareUrl: link?.url ?? null,
  };
}

type Handlers = {
  [M in BridgeMethod]: (
    params: ReturnType<(typeof bridgeMethods)[M]['params']['parse']>,
  ) => Promise<BridgeResult<M>>;
};

const handlers: Handlers = {
  async status() {
    const s = getRecordingSnapshot();
    const session = getSession();
    const recordings = (await store.list()).length;
    return {
      client: 'web',
      state: s.state,
      elapsedMs: elapsedMs(),
      markers: s.markers.length,
      signedIn: session.status === 'signed-in',
      userEmail: session.status === 'signed-in' ? session.user.email : null,
      recordings,
      awaitingPicker: !!s.pendingAgentStart,
    };
  },
  async start(p) {
    await startForAgent({
      source: p.source,
      systemAudio: p.audio,
      mic: p.mic,
      title: p.title,
      agent: p.agent ?? 'An AI agent',
    });
    return { state: 'recording' };
  },
  async addMarker(p) {
    const m = addMarker(p.label);
    return { atMs: m.atMs, label: m.label, count: getRecordingSnapshot().markers.length };
  },
  async pause() {
    pauseRecording();
    return { state: 'paused', elapsedMs: elapsedMs() };
  },
  async resume() {
    resumeRecording();
    return { state: 'recording', elapsedMs: elapsedMs() };
  },
  async stop() {
    const rec = await stopRecording();
    if (!rec) throw new HandlerError('internal', 'The recording was empty, so nothing was saved.');
    return summary(rec.id);
  },
  async list() {
    const recs = await store.list();
    return { recordings: await Promise.all(recs.map((r) => summary(r.id))) };
  },
  async get(p) {
    return summary(p.recordingId);
  },
  async rename(p) {
    const updated = await store.update(p.recordingId, { name: p.title });
    if (!updated) throw new HandlerError('not-found', `No recording with id "${p.recordingId}".`);
    await refreshLibrary();
    const link = linkForRecording(p.recordingId);
    if (link) await updateLink(link.slug, { title: p.title }).catch(() => {});
    return summary(p.recordingId);
  },
  async delete(p) {
    if (!(await store.get(p.recordingId)))
      throw new HandlerError('not-found', `No recording with id "${p.recordingId}".`);
    await store.delete(p.recordingId);
    await onLibraryChanged();
    return { deleted: true };
  },
  async read(p) {
    const r = await store.get(p.recordingId);
    if (!r) throw new HandlerError('not-found', `No recording with id "${p.recordingId}".`);
    const end = Math.min(p.offset + p.length, r.blob.size);
    const data = await blobToBase64(r.blob.slice(p.offset, end));
    return { data, eof: end >= r.blob.size, size: r.blob.size, mime: r.mime, title: r.name };
  },
  async screenshot() {
    const shot = await screenshot();
    return { pngBase64: await blobToBase64(shot.blob), width: shot.width, height: shot.height };
  },
  async share(p) {
    if (getSession().status !== 'signed-in')
      throw new HandlerError('not-signed-in', 'Not signed in.');
    if (!(await store.get(p.recordingId)))
      throw new HandlerError('not-found', `No recording with id "${p.recordingId}".`);
    const link = await shareRecording(p.recordingId);
    return { url: link.url, slug: link.slug };
  },
};

async function handle(sock: WebSocket, req: BridgeRequest): Promise<void> {
  const reply = (body: object): void => {
    if (sock.readyState === 1) sock.send(JSON.stringify({ type: 'response', id: req.id, ...body }));
  };
  const spec = bridgeMethods[req.method];
  const params = spec.params.safeParse(req.params ?? {});
  if (!params.success)
    return reply({ ok: false, error: { code: 'bad-request', message: 'Invalid parameters' } });
  try {
    const handler = handlers[req.method] as (p: unknown) => Promise<unknown>;
    reply({ ok: true, result: await handler(params.data) });
  } catch (e) {
    const code: BridgeErrorCode =
      e instanceof HandlerError || e instanceof RecordingError ? e.code : 'internal';
    reply({ ok: false, error: { code, message: (e as Error).message.slice(0, 1000) } });
  }
}
