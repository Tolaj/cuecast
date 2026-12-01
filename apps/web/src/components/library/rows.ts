import type { StoredRecording } from '@cuecast/core';
import type { Link, RecordingRecord } from '@cuecast/protocol';
import type { ExtensionRecording } from '@/lib/extension';

/**
 * One line of the library. Where the video is decides what can be done with it:
 * `here` it is in this browser, `extension` it is in this browser's Cuecast extension, `elsewhere`
 * another device holds it, `gone` the account says this browser has it but it doesn't, and `link`
 * there is only a link to a video recorded in another browser.
 */
export type Where = 'here' | 'extension' | 'elsewhere' | 'gone' | 'link';

export interface LibraryRow {
  id: string;
  where: Where;
  name: string;
  createdAt: number;
  durationMs: number;
  size: number;
  rec?: StoredRecording;
  ext?: ExtensionRecording;
  record?: RecordingRecord;
  /** The link people were given, if one is active. */
  link?: Link;
}

export interface RowInput {
  recordings: StoredRecording[];
  extension: { installed: boolean | undefined; recordings: ExtensionRecording[] };
  records: RecordingRecord[];
  links: Link[];
  deviceId: string;
}

/** Everything the library knows, one row per recording however many places mention it. */
export function buildRows({ recordings, extension, records, links, deviceId }: RowInput): {
  rows: LibraryRow[];
  ended: Link[];
} {
  const rows = new Map<string, LibraryRow>();
  for (const rec of recordings) {
    rows.set(rec.id, {
      id: rec.id,
      where: 'here',
      name: rec.name,
      createdAt: rec.createdAt,
      durationMs: rec.durationMs,
      size: rec.size,
      rec,
    });
  }
  for (const ext of extension.recordings) {
    if (rows.has(ext.id)) continue;
    rows.set(ext.id, {
      id: ext.id,
      where: 'extension',
      name: ext.name,
      createdAt: ext.createdAt,
      durationMs: ext.durationMs,
      size: ext.size,
      ext,
    });
  }
  for (const record of records) {
    const row = rows.get(record.id);
    if (row) {
      row.record = record;
      continue;
    }
    // Until we know what this browser's extension holds, a record it may hold isn't shown as gone.
    const maybeExtension =
      extension.installed === undefined && record.holders.some((h) => h.kind === 'extension');
    if (maybeExtension || record.deleteRequested) continue;
    rows.set(record.id, {
      id: record.id,
      where: record.holders.some((h) => h.deviceId === deviceId) ? 'gone' : 'elsewhere',
      name: record.name,
      createdAt: record.createdAt,
      durationMs: record.durationMs,
      size: record.size,
      record,
    });
  }

  const active = links.filter((l) => l.status === 'active');
  for (const link of active) {
    const row = rows.get(link.localRecordingId);
    if (!row) continue;
    // A copy on this device and another may each have a link: the one made here comes first.
    if (!row.link || (link.senderDeviceId === deviceId && row.link.senderDeviceId !== deviceId)) {
      row.link = link;
    }
  }
  const claimed = new Set([...rows.values()].map((r) => r.link?.slug).filter(Boolean));
  for (const link of active) {
    // Links whose video is in another browser, and has no record to hang on.
    if (claimed.has(link.slug) || rows.has(link.localRecordingId)) continue;
    rows.set(link.slug, {
      id: link.slug,
      where: 'link',
      name: link.title,
      createdAt: new Date(link.createdAt).getTime(),
      durationMs: link.durationMs,
      size: link.sizeBytes,
      link,
    });
  }
  return {
    rows: [...rows.values()].sort((a, b) => b.createdAt - a.createdAt),
    ended: links.filter((l) => l.status !== 'active'),
  };
}
