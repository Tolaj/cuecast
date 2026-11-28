'use client';

import {
  defaultRecordingName,
  makeThumbnail,
  type PendingSession,
  type StoredRecording,
} from '@cuecast/core';
import { saveRecording, store } from './library';

/**
 * Recordings that a tab was writing when it closed or crashed. Sessions still held by a live tab
 * (its Web Lock) are left alone, and empty ones are cleaned up quietly.
 */
export async function findAbandoned(): Promise<PendingSession[]> {
  const sessions = await store.listPending();
  if (!sessions.length) return [];
  const held = new Set(
    navigator.locks?.query ? ((await navigator.locks.query()).held ?? []).map((l) => l.name) : [],
  );
  const abandoned: PendingSession[] = [];
  for (const s of sessions) {
    if (held.has(`cuecast-rec-${s.id}`)) continue;
    if (s.chunkCount === 0) await store.deletePending(s.id).catch(() => {});
    else abandoned.push(s);
  }
  return abandoned.sort((a, b) => b.startedAt - a.startedAt);
}

/** Turns what was saved into a normal library recording. */
export async function recoverSession(s: PendingSession): Promise<StoredRecording | null> {
  const blob = await store.pendingBlob(s.id);
  if (!blob?.size) {
    await store.deletePending(s.id);
    return null;
  }
  const rec: StoredRecording = {
    id: crypto.randomUUID(),
    name: s.title?.trim() || `${defaultRecordingName(s.startedAt)} (recovered)`,
    createdAt: s.startedAt,
    durationMs: s.elapsedMs,
    mime: s.mime,
    ...(s.codecMime ? { codecMime: s.codecMime } : {}),
    size: blob.size,
    markers: s.markers,
    blob,
    thumb: await makeThumbnail(blob).catch(() => null),
  };
  await saveRecording(rec);
  await store.deletePending(s.id);
  return rec;
}

export async function discardSession(s: PendingSession): Promise<void> {
  await store.deletePending(s.id);
}
