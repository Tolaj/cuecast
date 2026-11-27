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

interface CuecastDB extends DBSchema {
  recordings: {
    key: string;
    value: StoredRecording;
    indexes: { createdAt: number };
  };
}

const DB_VERSION = 1;

export class RecordingStore {
  private dbp: Promise<IDBPDatabase<CuecastDB>> | null = null;

  constructor(private readonly dbName = 'cuecast') {}

  private db(): Promise<IDBPDatabase<CuecastDB>> {
    this.dbp ??= openDB<CuecastDB>(this.dbName, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('recordings')) {
          const s = db.createObjectStore('recordings', { keyPath: 'id' });
          s.createIndex('createdAt', 'createdAt');
        }
      },
    });
    return this.dbp;
  }

  async save(rec: StoredRecording): Promise<void> {
    await (await this.db()).put('recordings', rec);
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
    return next;
  }

  async delete(id: string): Promise<void> {
    await (await this.db()).delete('recordings', id);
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
