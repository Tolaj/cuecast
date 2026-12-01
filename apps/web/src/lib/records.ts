'use client';

import {
  ViewerClient,
  httpViewerSignaling,
  thumbnailDataUrl,
  type StoredRecording,
  type ViewerState,
} from '@cuecast/core';
import type { FetchRecordResponse, PutRecord, RecordingRecord } from '@cuecast/protocol';
import { useSyncExternalStore } from 'react';
import { api } from './api';
import { getRtcConfig } from './config';
import { getDeviceId } from './device';
import { refreshLibrary, setLibraryHooks, store } from './library';
import { getSession, subscribeSession } from './session';

/**
 * What the account knows about each recording (its details, and which devices hold the video), and
 * how this browser keeps that in step. The video itself never goes to the server: another device
 * that wants it asks the holder directly (see `getVideo`).
 */

export interface RecordsSnapshot {
  loaded: boolean;
  records: RecordingRecord[];
  /** Recordings made before signing in that the person hasn't yet said yes or no to. */
  pending: number;
}

let snap: RecordsSnapshot = { loaded: false, records: [], pending: 0 };
const SERVER = snap;
const listeners = new Set<() => void>();
function set(patch: Partial<RecordsSnapshot>): void {
  snap = { ...snap, ...patch };
  for (const l of listeners) l();
}

// ---------- What may be shown on other devices ----------

const KEY = 'cuecast:sync';
const PRIVATE_KEY = 'cuecast:sync:private';

interface Choice {
  /** Recordings made from this time on, while signed in, are added by themselves. */
  since: number;
  /** The person was signed out since `since` was set. */
  out: boolean;
  /** What they said about recordings made earlier. */
  earlier?: 'yes' | 'no';
}

function readChoice(): Choice | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Choice | null;
    return raw && typeof raw.since === 'number' ? raw : null;
  } catch {
    return null;
  }
}
function writeChoice(c: Choice): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    // Without storage the question simply comes back next time.
  }
}
function readPrivate(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(PRIVATE_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
function writePrivate(ids: Set<string>): void {
  try {
    localStorage.setItem(PRIVATE_KEY, JSON.stringify([...ids]));
  } catch {
    // Same as above.
  }
}

/** Tracks signing in and out, which is what makes a recording "earlier". */
function noteSession(): Choice | null {
  const signedIn = getSession().status === 'signed-in';
  const now = readChoice();
  if (signedIn && (!now || now.out)) {
    const next: Choice = {
      since: Date.now(),
      out: false,
      ...(now?.earlier ? { earlier: now.earlier } : {}),
    };
    writeChoice(next);
    return next;
  }
  if (!signedIn && getSession().status === 'signed-out' && now && !now.out) {
    const next = { ...now, out: true };
    writeChoice(next);
    return next;
  }
  return now;
}

const isPrivate = (id: string) => readPrivate().has(id);

/** Whether the person wants this recording on their other devices, going by their choices. */
function wanted(rec: Pick<StoredRecording, 'id' | 'createdAt'>, choice: Choice | null): boolean {
  if (!choice || isPrivate(rec.id)) return false;
  return rec.createdAt >= choice.since || choice.earlier === 'yes';
}

// ---------- Sync ----------

const me = () => getDeviceId();

async function recordBody(rec: StoredRecording): Promise<PutRecord> {
  const thumbnail = rec.thumb ? await thumbnailDataUrl(rec.thumb).catch(() => null) : null;
  return {
    deviceId: me(),
    kind: 'web',
    name: rec.name,
    createdAt: rec.createdAt,
    durationMs: rec.durationMs,
    size: rec.size,
    mime: rec.mime,
    ...(thumbnail ? { thumbnail } : {}),
  };
}

async function putRecord(rec: StoredRecording): Promise<void> {
  const next = await api<RecordingRecord>(`/recordings/${rec.id}`, {
    method: 'POST',
    json: await recordBody(rec),
  });
  set({ records: [next, ...snap.records.filter((r) => r.id !== next.id)] });
}

let running: Promise<void> | null = null;
let rerun = false;

/** Brings the account's records and this browser's recordings in line, both ways. */
export function syncRecords(): Promise<void> {
  if (running) {
    rerun = true;
    return running;
  }
  running = pass()
    .catch(() => {})
    .finally(() => {
      running = null;
      if (rerun) {
        rerun = false;
        void syncRecords();
      }
    });
  return running;
}

async function pass(): Promise<void> {
  const choice = noteSession();
  if (getSession().status !== 'signed-in') {
    set({ loaded: true, records: [], pending: 0 });
    return;
  }
  const { recordings } = await api<{ recordings: RecordingRecord[] }>('/recordings');
  const local = await store.list();
  const byId = new Map(recordings.map((r) => [r.id, r]));
  const mine = (r: RecordingRecord | undefined) => !!r?.holders.some((h) => h.deviceId === me());
  let changed = false;

  for (const rec of local) {
    const r = byId.get(rec.id);
    // Another device asked for this recording to be deleted.
    if (r?.deleteRequested && mine(r)) {
      await store.delete(rec.id);
      await api(`/recordings/${rec.id}?deviceId=${encodeURIComponent(me())}`, { method: 'DELETE' });
      changed = true;
      continue;
    }
    // A name changed on another device.
    if (r && mine(r) && r.name !== rec.name) {
      await store.update(rec.id, { name: r.name });
      changed = true;
    }
  }

  let pending = 0;
  for (const rec of local) {
    const r = byId.get(rec.id);
    if (r?.deleteRequested || mine(r) || isPrivate(rec.id)) continue;
    if (wanted(rec, choice)) await putRecord(rec).catch(() => {});
    else if (choice?.earlier === undefined) pending++;
  }
  if (changed) await refreshLibrary();
  const fresh = await api<{ recordings: RecordingRecord[] }>('/recordings');
  set({ loaded: true, records: fresh.recordings, pending });
}

/** The person's answer about recordings made before they signed in. */
export function answerEarlier(answer: 'yes' | 'no'): void {
  const now = noteSession() ?? { since: Date.now(), out: false };
  writeChoice({ ...now, earlier: answer });
  void syncRecords();
}

/** Adds (or takes back) one recording on the person's other devices. */
export async function setOnOtherDevices(rec: StoredRecording, on: boolean): Promise<void> {
  const keep = readPrivate();
  if (on) {
    keep.delete(rec.id);
    writePrivate(keep);
    await putRecord(rec);
  } else {
    keep.add(rec.id);
    writePrivate(keep);
    await api(`/recordings/${rec.id}?deviceId=${encodeURIComponent(me())}`, { method: 'DELETE' });
    set({
      records: snap.records.filter(
        (r) => r.id !== rec.id || r.holders.some((h) => h.deviceId !== me()),
      ),
    });
    await syncRecords();
  }
}

export const isOnOtherDevices = (record: RecordingRecord | undefined): boolean =>
  !!record?.holders.some((h) => h.deviceId === me());

/** Renames a record from any device. */
export async function renameRecord(id: string, name: string): Promise<void> {
  await api(`/recordings/${id}`, { method: 'PATCH', json: { name } });
  set({ records: snap.records.map((r) => (r.id === id ? { ...r, name } : r)) });
}

/** Removes a recording this device doesn't hold: its holders delete their copies. */
export async function askToDelete(id: string): Promise<void> {
  await api(`/recordings/${id}?deviceId=${encodeURIComponent(me())}`, { method: 'DELETE' });
  await syncRecords();
}

let started = false;

/** Starts keeping records in step. Safe to call from any page. */
export function startRecords(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  setLibraryHooks({
    saved: () => void syncRecords(),
    renamed: (id, name) => {
      if (getSession().status !== 'signed-in') return;
      void renameRecord(id, name).catch(() => {});
    },
    deleted: (id) => {
      if (getSession().status !== 'signed-in') return;
      void api(`/recordings/${id}?deviceId=${encodeURIComponent(me())}`, { method: 'DELETE' })
        .catch(() => {})
        .then(() => syncRecords());
    },
  });
  subscribeSession(() => void syncRecords());
  void syncRecords();
  setInterval(() => {
    if (document.visibilityState === 'visible') void syncRecords();
  }, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncRecords();
  });
}

/** This browser holds the video of a record the account lists: other devices may ask it for it. */
export const holdsSyncedRecord = (): boolean =>
  snap.records.some((r) => r.holders.some((h) => h.deviceId === me()));

export function subscribeRecords(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useRecords(): RecordsSnapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      startRecords();
      return () => listeners.delete(cb);
    },
    () => snap,
    () => SERVER,
  );
}

// ---------- Getting a video from another device ----------

export type GetState =
  | { kind: 'asking' }
  /** The other device is offline or hasn't answered yet. */
  | { kind: 'waiting'; online: boolean }
  | { kind: 'receiving'; received: number; total: number }
  | { kind: 'failed'; message: string };

let transfers: Record<string, GetState> = {};
const transferListeners = new Set<() => void>();
const clients = new Map<string, ViewerClient>();
function setTransfer(id: string, state: GetState | null): void {
  const { [id]: _old, ...rest } = transfers;
  transfers = state ? { ...rest, [id]: state } : rest;
  for (const l of transferListeners) l();
}

export function useTransfers(): Record<string, GetState> {
  return useSyncExternalStore(
    (cb) => {
      transferListeners.add(cb);
      return () => transferListeners.delete(cb);
    },
    () => transfers,
    () => ({}),
  );
}

export function cancelGetVideo(id: string): void {
  clients.get(id)?.stop();
  clients.delete(id);
  setTransfer(id, null);
}

/**
 * Gets a video from the device that holds it, straight from there, and keeps a copy in this
 * browser. The other device has to be online. Nothing passes through the server but the handshake.
 */
export async function getVideo(record: RecordingRecord): Promise<void> {
  if (clients.has(record.id)) return;
  setTransfer(record.id, { kind: 'asking' });
  let ask: FetchRecordResponse;
  try {
    ask = await api<FetchRecordResponse>(`/recordings/${record.id}/fetch`, {
      method: 'POST',
      json: { deviceId: me() },
    });
  } catch (e) {
    setTransfer(record.id, { kind: 'failed', message: (e as Error).message });
    return;
  }
  const fail = (message: string) => {
    clients.get(record.id)?.stop();
    clients.delete(record.id);
    setTransfer(record.id, { kind: 'failed', message });
  };
  const client = new ViewerClient({
    signaling: httpViewerSignaling('/api'),
    slug: ask.slug,
    getRtcConfig,
    onState: (s: ViewerState) => {
      if (!clients.has(record.id)) return;
      if (s.kind === 'connecting' || s.kind === 'negotiating') {
        setTransfer(record.id, { kind: 'waiting', online: ask.online });
      } else if (s.kind === 'offline' || s.kind === 'sender-left') {
        setTransfer(record.id, { kind: 'waiting', online: false });
      } else if (s.kind === 'receiving') {
        setTransfer(record.id, { kind: 'receiving', received: s.received, total: s.meta.size });
      } else if (s.kind === 'refused') {
        fail('That device can’t send it right now. Try again in a moment.');
      } else if (s.kind === 'failed') {
        fail('The devices couldn’t connect directly. A strict network may be in the way.');
      } else if (s.kind === 'ready') {
        void keep(record, s.file).then(
          () => {
            clients.delete(record.id);
            setTransfer(record.id, null);
          },
          (e: Error) => fail(e.message),
        );
      }
    },
  });
  clients.set(record.id, client);
  setTransfer(record.id, { kind: 'waiting', online: ask.online });
  client.start();
}

async function keep(
  record: RecordingRecord,
  file: {
    blob: Blob;
    complete: boolean;
    meta: {
      createdAt: number;
      markers: StoredRecording['markers'];
      codecMime?: string | undefined;
      mime: string;
      durationMs: number;
    };
  },
): Promise<void> {
  if (!file.complete) throw new Error('The video arrived incomplete. Try again.');
  const thumb = record.thumbnail
    ? await (await fetch(record.thumbnail)).blob().catch(() => null)
    : null;
  const rec: StoredRecording = {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    durationMs: file.meta.durationMs,
    mime: file.meta.mime,
    ...(file.meta.codecMime ? { codecMime: file.meta.codecMime } : {}),
    size: file.blob.size,
    markers: file.meta.markers,
    blob: file.blob,
    thumb,
  };
  await store.save(rec);
  await refreshLibrary();
  // This device holds a copy now, and the person asked for it, so it joins the record.
  const keepOff = readPrivate();
  keepOff.delete(rec.id);
  writePrivate(keepOff);
  await putRecord(rec);
}
