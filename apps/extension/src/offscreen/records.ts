import { thumbnailDataUrl, type StoredRecording } from '@cuecast/core';
import type { PutRecord, RecordingRecord } from '@cuecast/protocol';
import { ApiError, api, getAccessToken } from './api';
import { store } from './recording';
import { deviceId, setStandby } from './sender';

/**
 * Keeps the account's records of this extension's recordings in step: their name, date, length and
 * a small picture. The video stays here; another device that wants it asks this one directly. Works
 * only while the extension is signed in, and for recordings the person said may be shown.
 */

const KEY = 'cuecast:sync';
const NAMES_KEY = 'cuecast:sync:names';

interface Choice {
  /** Recordings made from this time on, while signed in, are added by themselves. */
  since: number;
  /** Signed out since `since` was set. */
  out: boolean;
  /** The answer about recordings made earlier. */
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
const writeChoice = (c: Choice) => localStorage.setItem(KEY, JSON.stringify(c));

/** The names as of the last sync, to tell a rename here from a rename on another device. */
function readNames(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

let pendingEarlier = 0;
let signedIn = false;

export const recordsStatus = () => ({ signedIn, pending: pendingEarlier });

const wanted = (rec: StoredRecording, choice: Choice): boolean =>
  rec.createdAt >= choice.since || choice.earlier === 'yes';

async function body(rec: StoredRecording): Promise<PutRecord> {
  const thumbnail = rec.thumb ? await thumbnailDataUrl(rec.thumb).catch(() => null) : null;
  return {
    deviceId: deviceId(),
    kind: 'extension',
    name: rec.name,
    createdAt: rec.createdAt,
    durationMs: rec.durationMs,
    size: rec.size,
    mime: rec.mime,
    ...(thumbnail ? { thumbnail } : {}),
  };
}

let running: Promise<void> | null = null;
let again = false;

export function syncRecords(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = pass()
    .catch(() => {})
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        void syncRecords();
      }
    });
  return running;
}

async function pass(): Promise<void> {
  const token = await getAccessToken();
  const now = readChoice();
  if (!token) {
    signedIn = false;
    pendingEarlier = 0;
    if (now && !now.out) writeChoice({ ...now, out: true });
    setStandby(false);
    return;
  }
  let choice = now;
  if (!choice || choice.out) {
    choice = {
      since: Date.now(),
      out: false,
      ...(choice?.earlier ? { earlier: choice.earlier } : {}),
    };
    writeChoice(choice);
  }
  signedIn = true;
  const me = deviceId();
  let list: RecordingRecord[];
  try {
    list = (await api<{ recordings: RecordingRecord[] }>('/recordings')).recordings;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) signedIn = false;
    return;
  }
  const local = await store.list();
  const localIds = new Set(local.map((r) => r.id));
  const byId = new Map(list.map((r) => [r.id, r]));
  const names = readNames();
  const mine = (r: RecordingRecord | undefined) => !!r?.holders.some((h) => h.deviceId === me);
  const forget = (id: string) =>
    api(`/recordings/${id}?deviceId=${encodeURIComponent(me)}`, { method: 'DELETE' }).catch(
      () => {},
    );

  // A record that says this extension has a video it no longer has: it was deleted here.
  for (const r of list) if (mine(r) && !localIds.has(r.id)) await forget(r.id);

  pendingEarlier = 0;
  for (const rec of local) {
    const r = byId.get(rec.id);
    if (r?.deleteRequested && mine(r)) {
      await store.delete(rec.id);
      await forget(rec.id);
      delete names[rec.id];
      continue;
    }
    if (r && mine(r)) {
      if (r.name !== rec.name) {
        // Renamed here since the last sync, or on another device.
        if (names[rec.id] !== undefined && names[rec.id] !== rec.name) {
          await api(`/recordings/${rec.id}`, { method: 'PATCH', json: { name: rec.name } }).catch(
            () => {},
          );
        } else {
          await store.update(rec.id, { name: r.name });
          names[rec.id] = r.name;
          continue;
        }
      }
      names[rec.id] = rec.name;
      continue;
    }
    if (r?.deleteRequested) continue;
    if (wanted(rec, choice)) {
      await api(`/recordings/${rec.id}`, { method: 'POST', json: await body(rec) }).catch(() => {});
      names[rec.id] = rec.name;
    } else if (choice.earlier === undefined) pendingEarlier++;
  }
  localStorage.setItem(NAMES_KEY, JSON.stringify(names));
  // Reachable for your other devices while this extension holds a recording listed in the account.
  const fresh = (await api<{ recordings: RecordingRecord[] }>('/recordings').catch(() => null))
    ?.recordings;
  setStandby(!!fresh?.some((r) => mine(r)));
}

export function answerEarlier(answer: 'yes' | 'no'): void {
  const now = readChoice() ?? { since: Date.now(), out: false };
  writeChoice({ ...now, earlier: answer });
  void syncRecords();
}

/** Syncs after changes (from any page of the extension), on a timer, and now. */
export function startRecords(): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  store.onChange(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void syncRecords(), 600);
  });
  setInterval(() => void syncRecords(), 60_000);
  void syncRecords();
}
