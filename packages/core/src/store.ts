import type { Marker } from '@cuecast/protocol';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

/** A recording as stored on this device. The video blob never leaves the browser except over P2P. */
export interface StoredRecording {
  id: string;
  name: string;
  createdAt: number;
  durationMs: number;
  mime: string;
  /** Full type with codecs when known (recordings before Phase 4 don't have it). */
  codecMime?: string;
  size: number;
  markers: Marker[];
  blob: Blob;
  thumb: Blob | null;
  /** Phase 1 sharing: the slug is derived from this secret server-side. */
  shareSecret?: string;
  /** The last slug the server assigned when this recording was shared. */
  shareSlug?: string;
}

export type RecordingSummary = Omit<StoredRecording, 'blob'>;

/**
 * A recording in progress, written as it happens so a crashed or closed tab can be recovered.
 * Removed once the finished recording is saved.
 */
export interface PendingSession {
  id: string;
  startedAt: number;
  /** Last time a chunk or marker was written. */
  updatedAt: number;
  mime: string;
  codecMime?: string | undefined;
  title?: string | undefined;
  markers: Marker[];
  /** Recorded time so far (excludes pauses). */
  elapsedMs: number;
  chunkCount: number;
}

interface PendingChunk {
  sessionId: string;
  index: number;
  blob: Blob;
}

interface CuecastDB extends DBSchema {
  recordings: {
    key: string;
    value: StoredRecording;
    indexes: { createdAt: number };
  };
  pendingSessions: { key: string; value: PendingSession };
  pendingChunks: { key: [string, number]; value: PendingChunk; indexes: { sessionId: string } };
}

const DB_VERSION = 2;

export class RecordingStore {
  private dbp: Promise<IDBPDatabase<CuecastDB>> | null = null;

  private channel: BroadcastChannel | null = null;

  constructor(private readonly dbName = 'cuecast') {}

  /** Other tabs, pages and workers of this origin using the same store are told of a change. */
  private changed(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    this.channel ??= new BroadcastChannel(`cuecast-store:${this.dbName}`);
    this.channel.postMessage('changed');
  }

  /** Calls `fn` when another context of this origin saves, renames or deletes a recording. */
  onChange(fn: () => void): () => void {
    if (typeof BroadcastChannel === 'undefined') return () => {};
    const listener = new BroadcastChannel(`cuecast-store:${this.dbName}`);
    listener.onmessage = () => fn();
    return () => listener.close();
  }

  private db(): Promise<IDBPDatabase<CuecastDB>> {
    this.dbp ??= openDB<CuecastDB>(this.dbName, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('recordings')) {
          const s = db.createObjectStore('recordings', { keyPath: 'id' });
          s.createIndex('createdAt', 'createdAt');
        }
        // v2: crash-safe recording.
        if (!db.objectStoreNames.contains('pendingSessions')) {
          db.createObjectStore('pendingSessions', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('pendingChunks')) {
          const c = db.createObjectStore('pendingChunks', { keyPath: ['sessionId', 'index'] });
          c.createIndex('sessionId', 'sessionId');
        }
      },
    });
    return this.dbp;
  }

  async save(rec: StoredRecording): Promise<void> {
    await (await this.db()).put('recordings', rec);
    this.changed();
  }

  async get(id: string): Promise<StoredRecording | undefined> {
    return (await this.db()).get('recordings', id);
  }

  /** Newest first. Loads blobs lazily in modern browsers since Blob values are references. */
  async list(): Promise<StoredRecording[]> {
    const all = await (await this.db()).getAllFromIndex('recordings', 'createdAt');
    return all.reverse();
  }

  async update(
    id: string,
    patch: Partial<Omit<StoredRecording, 'id'>>,
  ): Promise<StoredRecording | undefined> {
    const db = await this.db();
    const tx = db.transaction('recordings', 'readwrite');
    const rec = await tx.store.get(id);
    if (!rec) {
      await tx.done;
      return undefined;
    }
    const next = { ...rec, ...patch, id };
    await tx.store.put(next);
    await tx.done;
    this.changed();
    return next;
  }

  async delete(id: string): Promise<void> {
    await (await this.db()).delete('recordings', id);
    this.changed();
  }

  // ---------- Crash-safe recording ----------

  async beginPending(session: PendingSession): Promise<void> {
    await (await this.db()).put('pendingSessions', session);
  }

  /** Writes one MediaRecorder timeslice and bumps the session's progress in one transaction. */
  async putPendingChunk(
    sessionId: string,
    index: number,
    blob: Blob,
    progress: Pick<PendingSession, 'elapsedMs' | 'markers'>,
  ): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(['pendingChunks', 'pendingSessions'], 'readwrite');
    await tx.objectStore('pendingChunks').put({ sessionId, index, blob });
    const s = await tx.objectStore('pendingSessions').get(sessionId);
    if (s) {
      await tx.objectStore('pendingSessions').put({
        ...s,
        ...progress,
        chunkCount: Math.max(s.chunkCount, index + 1),
        updatedAt: Date.now(),
      });
    }
    await tx.done;
  }

  async updatePending(id: string, patch: Partial<Omit<PendingSession, 'id'>>): Promise<void> {
    const db = await this.db();
    const tx = db.transaction('pendingSessions', 'readwrite');
    const s = await tx.store.get(id);
    if (s) await tx.store.put({ ...s, ...patch, id, updatedAt: Date.now() });
    await tx.done;
  }

  async listPending(): Promise<PendingSession[]> {
    return (await this.db()).getAll('pendingSessions');
  }

  /** Reassembles the chunks written so far, in order. */
  async pendingBlob(id: string): Promise<Blob | null> {
    const db = await this.db();
    const s = await db.get('pendingSessions', id);
    if (!s) return null;
    const chunks = await db.getAllFromIndex('pendingChunks', 'sessionId', id);
    chunks.sort((a, b) => a.index - b.index);
    return new Blob(
      chunks.map((c) => c.blob),
      { type: s.mime },
    );
  }

  async deletePending(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(['pendingChunks', 'pendingSessions'], 'readwrite');
    await tx.objectStore('pendingChunks').delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
    await tx.objectStore('pendingSessions').delete(id);
    await tx.done;
  }

  close(): void {
    void this.dbp?.then((d) => d.close());
    this.dbp = null;
  }
}

export interface StorageUsage {
  usage: number;
  quota: number;
  persisted: boolean;
}

export async function getStorageUsage(): Promise<StorageUsage | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  const persisted = (await navigator.storage.persisted?.()) ?? false;
  return { usage, quota, persisted };
}

/** Asks the browser not to evict recordings when disk space is low. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
