import { describe, expect, it } from 'vitest';
import {
  SLUG_LENGTH,
  newSlug,
  joinResponseSchema,
  presenceSchema,
  pushPayloadSchema,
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

describe('signaling', () => {
  it('accepts a join answer or a refusal, nothing else', () => {
    const ok = { ok: true, sessionId: 'a'.repeat(22), key: 'b'.repeat(22), senderOnline: true };
    expect(joinResponseSchema.safeParse(ok).success).toBe(true);
    for (const reason of ['revoked', 'expired', 'full', 'not-found']) {
      expect(joinResponseSchema.safeParse({ ok: false, reason }).success).toBe(true);
    }
    expect(joinResponseSchema.safeParse({ ok: false, reason: 'other' }).success).toBe(false);
  });

  it('validates presence and push payloads', () => {
    const push = { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'k', auth: 'a' } };
    expect(presenceSchema.safeParse({ deviceId: 'device-123', online: true, push }).success).toBe(
      true,
    );
    expect(presenceSchema.safeParse({ deviceId: '', online: true }).success).toBe(false);
    expect(
      pushPayloadSchema.safeParse({
        type: 'viewer',
        slug: SLUG,
        sessionId: 's'.repeat(22),
        title: 'Demo',
      }).success,
    ).toBe(true);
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
