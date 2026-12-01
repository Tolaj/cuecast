import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { extFor, formatBytes, formatDuration, randomId, safeFilename } from './format';
import { MIME_CANDIDATES, baseMime, pickMime } from './mime';
import { COVER, bubblePosition, bubbleRect, captureStage, placeCircle } from './camera';
import { DEFAULT_QUALITY, toQuality, videoBitrate, videoConstraints } from './quality';
import { shareBoxAudio, soundLevel } from './recorder';
import { RecordingStore, type StoredRecording } from './store';

describe('recording quality', () => {
  it('limits the size only when asked to', () => {
    expect(videoConstraints(DEFAULT_QUALITY)).toEqual({ frameRate: { ideal: 30, max: 30 } });
    expect(videoConstraints({ resolution: '720p', frameRate: 60 })).toEqual({
      frameRate: { ideal: 60, max: 60 },
      width: { max: 1280 },
      height: { max: 720 },
    });
  });

  it('spends more bits on smoother video and fewer on smaller', () => {
    expect(videoBitrate(DEFAULT_QUALITY)).toBe(5_000_000);
    expect(videoBitrate({ resolution: '720p', frameRate: 30 })).toBe(3_000_000);
    expect(videoBitrate({ resolution: '1080p', frameRate: 60 })).toBe(7_500_000);
  });

  it('ignores saved values it no longer knows', () => {
    expect(toQuality('4k', '24')).toEqual(DEFAULT_QUALITY);
    expect(toQuality('720p', '60')).toEqual({ resolution: '720p', frameRate: 60 });
  });
});

describe('share box sound', () => {
  it('starts with the audio switch on when sound is wanted, and offers none when not', () => {
    expect(shareBoxAudio(true)).toEqual({
      audio: true,
      systemAudio: 'include',
      windowAudio: 'system',
      audioSelection: 'preferred',
    });
    expect(shareBoxAudio(false)).toEqual({
      audio: false,
      systemAudio: 'exclude',
      windowAudio: 'exclude',
    });
  });
});

describe('camera circle', () => {
  it('sits in the bottom left corner, sized to the shorter side', () => {
    expect(bubbleRect(1920, 1080)).toEqual({ x: 32, y: 789, size: 259 });
    expect(bubbleRect(500, 1000)).toEqual({ x: 15, y: 865, size: 120 });
  });

  it('moves anywhere inside the picture and no further', () => {
    expect(bubbleRect(1920, 1080, { x: 1, y: 0 })).toEqual({ x: 1629, y: 32, size: 259 });
    expect(bubbleRect(1920, 1080, { x: 7, y: -1 })).toEqual({ x: 1629, y: 32, size: 259 });
    const at = { x: 0.25, y: 0.6 };
    const { x, y } = bubbleRect(1920, 1080, at);
    expect(bubblePosition(1920, 1080, x, y).x).toBeCloseTo(at.x, 2);
    expect(bubblePosition(1920, 1080, x, y).y).toBeCloseTo(at.y, 2);
    expect(bubblePosition(1920, 1080, -500, 5000)).toEqual({ x: 0, y: 1 });
  });
});

describe('where the recorded picture lies on a page', () => {
  const view = {
    innerWidth: 1200,
    innerHeight: 700,
    outerWidth: 1200,
    outerHeight: 800,
    screenX: 100,
    screenY: 50,
    screen: { width: 1600, height: 1000 },
  };

  it('is the page itself for a recorded tab', () => {
    expect(captureStage('browser', { width: 2400, height: 1400 }, view)).toEqual({
      left: 0,
      top: 0,
      width: 1200,
      height: 700,
    });
  });

  it('is the whole screen, reaching beyond the page', () => {
    expect(captureStage('monitor', { width: 3200, height: 2000 }, view)).toEqual({
      left: -100,
      top: -150,
      width: 1600,
      height: 1000,
    });
  });

  it('is the browser window, bars included', () => {
    expect(captureStage('window', { width: 2400, height: 1600 }, view)).toEqual({
      left: 0,
      top: -100,
      width: 1200,
      height: 800,
    });
  });

  it('allows for a zoomed page', () => {
    const zoomed = { ...view, innerWidth: 600, innerHeight: 350 };
    expect(captureStage('monitor', { width: 1600, height: 1000 }, zoomed, 2)).toEqual({
      left: -50,
      top: -75,
      width: 800,
      height: 500,
    });
  });

  it('records the circle where, and as large as, the page showed it', () => {
    const spot = { circle: { left: 21, top: 511, size: 168 }, view };
    for (const [surface, width, height] of [
      ['browser', 2400, 1400],
      ['monitor', 3200, 2000],
      ['window', 2400, 1600],
    ] as const) {
      const picture = { width, height, surface };
      const at = placeCircle(picture, spot);
      const drawn = bubbleRect(width, height, at);
      // Back in the page's pixels, it is the same circle, a touch larger.
      const stage = captureStage(surface, picture, view);
      const scale = width / stage.width;
      const middle = (corner: number, start: number) => start + (corner + drawn.size / 2) / scale;
      expect(drawn.size / scale).toBeCloseTo(168 * COVER, 0);
      expect(Math.abs(middle(drawn.x, stage.left) - 105)).toBeLessThan(2.5);
      expect(Math.abs(middle(drawn.y, stage.top) - 595)).toBeLessThan(2.5);
    }
  });

  it('falls back to the page for some other screen or window', () => {
    expect(captureStage('window', { width: 900, height: 900 }, view).width).toBe(1200);
    expect(captureStage('monitor', { width: 2560, height: 1080 }, view).width).toBe(1200);
    expect(captureStage('monitor', null, view).height).toBe(700);
  });
});

describe('soundLevel', () => {
  const tone = (amplitude: number) => new Float32Array(256).fill(amplitude);

  it('runs from silence to full on a decibel scale', () => {
    expect(soundLevel(tone(0))).toBe(0);
    expect(soundLevel(tone(0.0005))).toBe(0);
    expect(soundLevel(tone(0.01))).toBeCloseTo(0.4, 2);
    expect(soundLevel(tone(1))).toBe(1);
  });
});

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

describe('pending recordings (crash safety)', () => {
  it('stores chunks as they arrive and reassembles them in order', async () => {
    const store = new RecordingStore(`test-${Math.random()}`);
    await store.beginPending({
      id: 's1',
      startedAt: 1,
      updatedAt: 1,
      mime: 'video/webm',
      markers: [],
      elapsedMs: 0,
      chunkCount: 0,
    });
    // Writes can land out of order; reassembly sorts by index.
    await store.putPendingChunk('s1', 1, new Blob([new Uint8Array([3, 4])]), {
      elapsedMs: 2000,
      markers: [],
    });
    await store.putPendingChunk('s1', 0, new Blob([new Uint8Array([1, 2])]), {
      elapsedMs: 1000,
      markers: [{ atMs: 500, label: 'Hi' }],
    });
    await store.updatePending('s1', { title: 'Crash test' });

    const [s] = await store.listPending();
    expect(s).toMatchObject({ id: 's1', chunkCount: 2, title: 'Crash test' });
    const blob = await store.pendingBlob('s1');
    expect(Array.from(new Uint8Array(await blob!.arrayBuffer()))).toEqual([1, 2, 3, 4]);
    expect(blob!.type).toBe('video/webm');

    await store.deletePending('s1');
    expect(await store.listPending()).toEqual([]);
    expect(await store.pendingBlob('s1')).toBeNull();
    store.close();
  });
});
