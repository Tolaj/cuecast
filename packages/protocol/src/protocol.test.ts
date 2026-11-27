import { describe, expect, it } from 'vitest';
import {
  SLUG_LENGTH,
  newSlug,
  parseClientMessage,
  parseServerMessage,
  recordingMetaSchema,
  rtcConfigSchema,
  slugSchema,
  transferControlSchema,
  createLinkSchema,
  updateLinkSchema,
} from './index';

const SLUG = 'AbCdEfGh12345678';

describe('slugs', () => {
  it('generates unique slugs that pass validation', () => {
    const slugs = new Set(Array.from({ length: 1000 }, newSlug));
    expect(slugs.size).toBe(1000);
    for (const s of slugs) {
      expect(s).toHaveLength(SLUG_LENGTH);
      expect(slugSchema.safeParse(s).success).toBe(true);
    }
  });

  it('rejects short or unsafe slugs', () => {
    expect(slugSchema.safeParse('short').success).toBe(false);
    expect(slugSchema.safeParse('../../etc/passwd/xx').success).toBe(false);
    expect(slugSchema.safeParse('a'.repeat(65)).success).toBe(false);
  });
});

describe('client messages', () => {
  it('parses host, join and delivered', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'host', slugs: [SLUG] })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ type: 'join', slug: SLUG })).ok).toBe(true);
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'delivered', slug: SLUG, viewerId: 'viewer-123', bytes: 10 }),
      ).ok,
    ).toBe(true);
  });

  it('tells sender and viewer signals apart by `to`', () => {
    const offer = { sdp: { type: 'offer', sdp: 'v=0' } };
    const host = parseClientMessage(
      JSON.stringify({ type: 'signal', to: 'viewer-123', data: offer }),
    );
    const viewer = parseClientMessage(JSON.stringify({ type: 'signal', data: offer }));
    expect(host.ok && 'to' in host.value).toBe(true);
    expect(viewer.ok && !('to' in viewer.value)).toBe(true);
  });

  it('accepts ICE candidates', () => {
    const msg = {
      type: 'signal',
      data: {
        candidate: {
          candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      },
    };
    expect(parseClientMessage(JSON.stringify(msg)).ok).toBe(true);
  });

  it('rejects junk', () => {
    expect(parseClientMessage('not json').ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'nope' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'host', slugs: ['tiny'] })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'host', slugs: [] })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'join', slug: 'bad slug!!' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'signal', data: { foo: 1 } })).ok).toBe(false);
  });
});

describe('server messages', () => {
  it('parses every refusal reason', () => {
    for (const reason of ['offline', 'revoked', 'expired', 'full', 'not-found']) {
      expect(parseServerMessage(JSON.stringify({ type: 'refused', reason })).ok).toBe(true);
    }
    expect(parseServerMessage(JSON.stringify({ type: 'refused', reason: 'other' })).ok).toBe(false);
  });
});

describe('transfer control', () => {
  it('defaults markers and allowDownload', () => {
    const meta = transferControlSchema.parse({
      type: 'meta',
      name: 'Demo',
      size: 100,
      mime: 'video/webm',
      durationMs: 1000,
      createdAt: 1,
      fingerprint: 'r1:100:1',
    });
    expect(meta).toMatchObject({ markers: [], allowDownload: true, offset: 0 });
    expect(transferControlSchema.parse({ type: 'request' })).toEqual({
      type: 'request',
      resumeFrom: 0,
    });
  });
});

describe('misc schemas', () => {
  it('validates recording meta and rtc config', () => {
    expect(
      recordingMetaSchema.safeParse({
        id: 'r1',
        name: 'x',
        createdAt: 1,
        durationMs: 2,
        mime: 'video/mp4',
        size: 3,
        markers: [{ atMs: 0, label: 'Intro' }],
      }).success,
    ).toBe(true);
    expect(rtcConfigSchema.safeParse({ iceServers: [{ urls: 'stun:x' }] }).success).toBe(true);
  });
});

describe('api schemas', () => {
  const base = {
    localRecordingId: 'rec_123',
    senderDeviceId: 'dev_456',
    title: '  Demo  ',
    durationMs: 1000,
    sizeBytes: 10,
    mime: 'video/mp4',
  };

  it('accepts a minimal link and applies defaults', () => {
    const v = createLinkSchema.parse(base);
    expect(v).toMatchObject({ title: 'Demo', allowDownload: true, keepSharing: true });
  });

  it('only accepts small JPEG data URLs as thumbnails', () => {
    expect(
      createLinkSchema.safeParse({ ...base, thumbnail: 'data:image/jpeg;base64,AAAA' }).success,
    ).toBe(true);
    expect(
      createLinkSchema.safeParse({ ...base, thumbnail: 'data:image/png;base64,AAAA' }).success,
    ).toBe(false);
    expect(createLinkSchema.safeParse({ ...base, thumbnail: 'javascript:alert(1)' }).success).toBe(
      false,
    );
    const huge = 'data:image/jpeg;base64,' + 'A'.repeat(60_000);
    expect(createLinkSchema.safeParse({ ...base, thumbnail: huge }).success).toBe(false);
  });

  it('rejects unsafe recording ids and empty updates', () => {
    expect(createLinkSchema.safeParse({ ...base, localRecordingId: '../x' }).success).toBe(false);
    expect(updateLinkSchema.safeParse({}).success).toBe(false);
    expect(updateLinkSchema.safeParse({ expiresAt: null }).success).toBe(true);
  });
});
