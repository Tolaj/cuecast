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
import { EXTENSION_VERSION } from '../shared/config';
import { call } from '../shared/messages';
import { getAccessToken } from './api';
import {
  RecordingError,
  addMarker,
  getRecordingStatus,
  pauseRecording,
  resumeRecording,
  screenshot,
  startRecording,
  stopRecording,
  store,
} from './recording';
import { linkForRecording, shareRecording, sync } from './sender';

/**
 * Connects the extension to the local cuecast-mcp bridge (as client "extension"). It lives in the
 * offscreen document, which stays open with the browser, so agents can record even when no
 * Cuecast tab is open.
 */

const STORAGE_KEY = 'cuecast:bridge';
const RETRY_MS = 3000;

export type BridgeStatus = 'unpaired' | 'connecting' | 'connected' | 'unreachable' | 'bad-token';

let status: BridgeStatus = 'unpaired';
let ws: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let onChange: (s: BridgeStatus) => void = () => {};

export const onBridgeChange = (fn: (s: BridgeStatus) => void) => {
  onChange = fn;
};
export const bridgeStatus = () => status;

function setStatus(s: BridgeStatus): void {
  status = s;
  onChange(s);
}

function readPairing(): { token: string; port: number } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as {
      token?: string;
      port?: number;
    } | null;
    if (!raw || !pairingTokenSchema.safeParse(raw.token).success) return null;
    return { token: raw.token!, port: Number(raw.port) || BRIDGE_DEFAULT_PORT };
  } catch {
    return null;
  }
}

export function connectBridge(): void {
  if (retry) clearTimeout(retry);
  retry = null;
  const pairing = readPairing();
  if (!pairing) return setStatus('unpaired');
  if (ws && ws.readyState <= 1) return;

  const sock = new WebSocket(`ws://127.0.0.1:${pairing.port}`);
  ws = sock;
  let welcomed = false;
  let badToken = false;
  if (status !== 'connected') setStatus('connecting');
  sock.onopen = () =>
    sock.send(
      JSON.stringify({
        type: 'hello',
        token: pairing.token,
        client: 'extension',
        version: EXTENSION_VERSION,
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
      setStatus('connected');
    } else if (msg.type === 'bye' && msg.reason === 'bad-token') {
      badToken = true;
    } else if (msg.type === 'request') {
      void handle(sock, msg);
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    if (badToken) return setStatus('bad-token');
    setStatus(welcomed ? 'connecting' : 'unreachable');
    if (readPairing()) retry = setTimeout(connectBridge, RETRY_MS);
  };
}

export function pair(code: string, port: number): void {
  const token = code.trim();
  if (!pairingTokenSchema.safeParse(token).success) {
    throw new Error('That doesn’t look like a Cuecast pairing code. It starts with cc_pair_.');
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, port }));
  ws?.close();
  ws = null;
  connectBridge();
}

export function unpair(): void {
  localStorage.removeItem(STORAGE_KEY);
  if (retry) clearTimeout(retry);
  const sock = ws;
  ws = null;
  sock?.close();
  setStatus('unpaired');
}

// ---------- Requests ----------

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
  return {
    recordingId: r.id,
    title: r.name,
    createdAt: new Date(r.createdAt).toISOString(),
    durationMs: r.durationMs,
    sizeBytes: r.size,
    mime: r.mime,
    markers: r.markers,
    shareUrl: linkForRecording(id)?.url ?? null,
  };
}

type Handlers = {
  [M in BridgeMethod]: (
    params: ReturnType<(typeof bridgeMethods)[M]['params']['parse']>,
  ) => Promise<BridgeResult<M>>;
};

const handlers: Handlers = {
  async status() {
    const s = getRecordingStatus();
    const auth = await call<{ user: { email: string } | null }>({
      target: 'background',
      type: 'auth.status',
    });
    return {
      client: 'extension',
      state: s.state,
      elapsedMs: s.elapsedMs,
      markers: s.markers.length,
      signedIn: !!auth.user,
      userEmail: auth.user?.email ?? null,
      recordings: (await store.list()).length,
      awaitingPicker: false,
    };
  },
  async start(p) {
    // A tab the user has invoked Cuecast on records without a picker; anything else uses Chrome's.
    let capture: {
      streamId: string;
      streamKind: 'tab' | 'desktop';
      canRequestAudio?: boolean;
    } | null = null;
    if (p.source === 'tab') {
      capture = await call<{ streamId: string }>({ target: 'background', type: 'tabStreamId' })
        .then((r) => ({ streamId: r.streamId, streamKind: 'tab' as const }))
        .catch(() => null);
    }
    if (!capture) {
      const d = await call<{ streamId: string; canRequestAudio: boolean }>({
        target: 'background',
        type: 'desktopStreamId',
        source: p.source,
      }).catch((e: Error & { code?: string }) => {
        throw new HandlerError(
          e.code === 'picker-cancelled' ? 'picker-cancelled' : 'internal',
          e.message,
        );
      });
      capture = { streamId: d.streamId, streamKind: 'desktop', canRequestAudio: d.canRequestAudio };
    }
    await startRecording({
      source: p.source,
      ...capture,
      audio: p.audio,
      mic: p.mic,
      title: p.title,
      agent: p.agent ?? 'An AI agent',
    });
    return { state: 'recording' };
  },
  async addMarker(p) {
    const m = addMarker(p.label);
    return { atMs: m.atMs, label: m.label, count: getRecordingStatus().markers.length };
  },
  async pause() {
    pauseRecording();
    return { state: 'paused', elapsedMs: getRecordingStatus().elapsedMs };
  },
  async resume() {
    resumeRecording();
    return { state: 'recording', elapsedMs: getRecordingStatus().elapsedMs };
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
    if (!(await store.update(p.recordingId, { name: p.title }))) {
      throw new HandlerError('not-found', `No recording with id "${p.recordingId}".`);
    }
    return summary(p.recordingId);
  },
  async delete(p) {
    if (!(await store.get(p.recordingId)))
      throw new HandlerError('not-found', `No recording with id "${p.recordingId}".`);
    await store.delete(p.recordingId);
    await sync();
    return { deleted: true };
  },
  async read(p) {
    const r = await store.get(p.recordingId);
    if (!r) throw new HandlerError('not-found', `No recording with id "${p.recordingId}".`);
    const end = Math.min(p.offset + p.length, r.blob.size);
    return {
      data: await blobToBase64(r.blob.slice(p.offset, end)),
      eof: end >= r.blob.size,
      size: r.blob.size,
      mime: r.mime,
      title: r.name,
    };
  },
  async screenshot() {
    const shot = await screenshot();
    return { pngBase64: await blobToBase64(shot.blob), width: shot.width, height: shot.height };
  },
  async share(p) {
    if (!(await getAccessToken())) throw new HandlerError('not-signed-in', 'Not signed in.');
    const link = await shareRecording(p.recordingId);
    return { url: link.url, slug: link.slug };
  },
};

async function handle(sock: WebSocket, req: BridgeRequest): Promise<void> {
  const reply = (body: object): void => {
    if (sock.readyState === 1) sock.send(JSON.stringify({ type: 'response', id: req.id, ...body }));
  };
  const params = bridgeMethods[req.method].params.safeParse(req.params ?? {});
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
