import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { extFor, formatBytes, formatDuration, randomId, safeFilename } from './format';
import { MIME_CANDIDATES, baseMime, pickMime } from './mime';
import { RecordingStore, type StoredRecording } from './store';

describe('pickMime', () => {
  it('prefers MP4 H.264, then WebM VP9, then VP8', () => {
    expect(pickMime(() => true)).toBe('video/mp4;codecs=avc1,opus');
    expect(pickMime((t) => t.startsWith('video/webm'))).toBe('video/webm;codecs=vp9,opus');
    expect(pickMime((t) => t.includes('vp8'))).toBe('video/webm;codecs=vp8,opus');
    expect(pickMime(() => false)).toBe('');
    expect(MIME_CANDIDATES[0]).toContain('avc1');
  });

  it('strips codec parameters', () => {
    expect(baseMime('video/webm;codecs=vp9,opus')).toBe('video/webm');
    expect(baseMime('')).toBe('video/webm');
  });
});

describe('format helpers', () => {
  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
  });

  it('formats bytes', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(40 * 1024 * 1024)).toBe('40 MB');
  });

  it('builds safe filenames and extensions', () => {
    expect(safeFilename('a/b:c?')).toBe('a-b-c-');
    expect(safeFilename('   ')).toBe('recording');
    expect(extFor('video/mp4')).toBe('mp4');
    expect(extFor('video/webm')).toBe('webm');
  });

  it('generates URL-safe random ids', () => {
    const id = randomId(24);
    expect(id).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(randomId()).not.toBe(id);
  });
});

describe('RecordingStore', () => {
  const rec = (id: string, createdAt: number): StoredRecording => ({
    id,
    name: `Rec ${id}`,
    createdAt,
    durationMs: 1000,
    mime: 'video/webm',
    size: 3,
    markers: [{ atMs: 10, label: 'Start' }],
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'video/webm' }),
    thumb: null,
  });

  it('saves, lists newest first, updates and deletes', async () => {
    const store = new RecordingStore(`test-${Math.random()}`);
    await store.save(rec('a', 1));
    await store.save(rec('b', 2));

    expect((await store.list()).map((r) => r.id)).toEqual(['b', 'a']);

    const updated = await store.update('a', { name: 'Renamed' });
    expect(updated?.name).toBe('Renamed');
    expect((await store.get('a'))?.markers).toEqual([{ atMs: 10, label: 'Start' }]);
    expect(await store.update('missing', { name: 'x' })).toBeUndefined();

    await store.delete('a');
    expect((await store.list()).map((r) => r.id)).toEqual(['b']);
    store.close();
  });
});
