import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, type Database } from './mongo';
import {
  consumeSession,
  createOrReuseLink,
  createSession,
  deleteLink,
  deleteUserCascade,
  findLinkBySlug,
  linkStatus,
  listLinks,
  recordView,
  revokeLink,
  updateLink,
  upsertGoogleUser,
  type NewLink,
} from './repos';

let mongod: MongoMemoryServer;
let db: Database;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  db = await connectDatabase(mongod.getUri(), 'cuecast-test');
}, 120_000);

afterAll(async () => {
  await db?.close();
  await mongod?.stop();
});

beforeEach(async () => {
  await Promise.all(Object.values(db.m).map((model) => model.deleteMany({})));
});

const profile = { sub: 'google-1', email: 'a@example.com', name: 'Ada', picture: null };

function newLink(ownerId: Types.ObjectId, over: Partial<NewLink> = {}): NewLink {
  return {
    ownerId,
    title: 'Demo',
    durationMs: 1000,
    sizeBytes: 100,
    mime: 'video/mp4',
    localRecordingId: 'rec-1',
    senderDeviceId: 'dev-1',
    allowDownload: true,
    keepSharing: true,
    ...over,
  };
}

describe('indexes', () => {
  it('creates the TTL and unique indexes', async () => {
    const links = await db.m.shareLinks.collection.indexes();
    const ttl = links.find((i) => i.key.expiresAt === 1);
    expect(ttl?.expireAfterSeconds).toBe(30 * 24 * 3600);
    expect(links.find((i) => i.key.slug === 1)?.unique).toBe(true);
    const views = await db.m.viewEvents.collection.indexes();
    expect(views.find((i) => i.key.at === 1)?.expireAfterSeconds).toBe(90 * 24 * 3600);
    const sessions = await db.m.sessions.collection.indexes();
    expect(sessions.find((i) => i.key.expiresAt === 1)?.expireAfterSeconds).toBe(0);
  });
});

describe('users', () => {
  it('upserts by Google subject and updates the profile on later logins', async () => {
    const a = await upsertGoogleUser(db.m, profile);
    const b = await upsertGoogleUser(db.m, { ...profile, name: 'Ada L.' });
    expect(b._id.equals(a._id)).toBe(true);
    expect(b.name).toBe('Ada L.');
    expect(b.createdAt.getTime()).toBe(a.createdAt.getTime());
    expect(await db.m.users.countDocuments()).toBe(1);
  });

  it('deletes everything a user owns', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    const other = await upsertGoogleUser(db.m, { ...profile, sub: 'google-2' });
    const { link } = await createOrReuseLink(db.m, newLink(u._id));
    await createOrReuseLink(db.m, newLink(other._id));
    await recordView(db.m, link.slug, { bytes: 1, completed: true });
    await createSession(db.m, {
      userId: u._id,
      tokenHash: 'h1',
      userAgent: '',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 1e6),
    });

    const slugs = await deleteUserCascade(db.m, u._id);
    expect(slugs).toEqual([link.slug]);
    expect(await db.m.users.countDocuments()).toBe(1);
    expect(await db.m.shareLinks.countDocuments()).toBe(1);
    expect(await db.m.viewEvents.countDocuments()).toBe(0);
    expect(await db.m.sessions.countDocuments()).toBe(0);
  });
});

describe('sessions', () => {
  it('consumes a refresh token exactly once', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    await createSession(db.m, {
      userId: u._id,
      tokenHash: 'abc',
      userAgent: 'test',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const [a, b] = await Promise.all([consumeSession(db.m, 'abc'), consumeSession(db.m, 'abc')]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it('rejects expired sessions', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    await createSession(db.m, {
      userId: u._id,
      tokenHash: 'old',
      userAgent: '',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(await consumeSession(db.m, 'old')).toBeNull();
  });
});

describe('share links', () => {
  it('reuses the active link for the same recording and device', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    const first = await createOrReuseLink(db.m, newLink(u._id));
    const again = await createOrReuseLink(db.m, newLink(u._id, { title: 'Renamed' }));
    const otherDevice = await createOrReuseLink(db.m, newLink(u._id, { senderDeviceId: 'dev-2' }));

    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.link.slug).toBe(first.link.slug);
    expect(again.link.title).toBe('Renamed');
    expect(otherDevice.link.slug).not.toBe(first.link.slug);
    expect(first.link.slug).toMatch(/^[0-9A-Za-z]{16}$/);
  });

  it('concurrent shares of the same recording end up with one link', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => createOrReuseLink(db.m, newLink(u._id))),
    );
    expect(new Set(results.map((r) => r.link.slug)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await db.m.shareLinks.countDocuments()).toBe(1);
  });

  it('replaces an expired link with a fresh one', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    const old = await createOrReuseLink(
      db.m,
      newLink(u._id, { expiresAt: new Date(Date.now() + 50) }),
    );
    await new Promise((r) => setTimeout(r, 80));
    const fresh = await createOrReuseLink(db.m, newLink(u._id));
    expect(fresh.created).toBe(true);
    expect(fresh.link.slug).not.toBe(old.link.slug);
    expect(linkStatus((await findLinkBySlug(db.m, old.link.slug))!)).toBe('expired');
  });

  it('mints a new link once the old one is revoked', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    const first = await createOrReuseLink(db.m, newLink(u._id));
    await revokeLink(db.m, u._id, first.link.slug);
    const second = await createOrReuseLink(db.m, newLink(u._id));
    expect(second.created).toBe(true);
    expect(second.link.slug).not.toBe(first.link.slug);
  });

  it('reports status from revocation and expiry', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    const { link } = await createOrReuseLink(
      db.m,
      newLink(u._id, { expiresAt: new Date(Date.now() - 1000) }),
    );
    expect(linkStatus(link)).toBe('expired');
    const revoked = await revokeLink(db.m, u._id, link.slug);
    expect(revoked && linkStatus(revoked)).toBe('revoked');
    expect(revoked?.keepSharing).toBe(false);
    expect(linkStatus({})).toBe('active');
  });

  it('only lets the owner update, revoke or delete', async () => {
    const owner = await upsertGoogleUser(db.m, profile);
    const stranger = await upsertGoogleUser(db.m, { ...profile, sub: 'google-2' });
    const { link } = await createOrReuseLink(db.m, newLink(owner._id));

    expect(await updateLink(db.m, stranger._id, link.slug, { title: 'x' })).toBeNull();
    expect(await revokeLink(db.m, stranger._id, link.slug)).toBeNull();
    expect(await deleteLink(db.m, stranger._id, link.slug)).toBe(false);

    const updated = await updateLink(db.m, owner._id, link.slug, {
      title: 'New',
      allowDownload: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(updated).toMatchObject({ title: 'New', allowDownload: false });
    const cleared = await updateLink(db.m, owner._id, link.slug, { expiresAt: null });
    expect(cleared?.expiresAt).toBeUndefined();

    expect(await listLinks(db.m, owner._id)).toHaveLength(1);
    expect(await listLinks(db.m, stranger._id)).toHaveLength(0);
    expect(await deleteLink(db.m, owner._id, link.slug)).toBe(true);
    expect(await findLinkBySlug(db.m, link.slug)).toBeNull();
  });

  it('records views without storing anything identifying', async () => {
    const u = await upsertGoogleUser(db.m, profile);
    const { link } = await createOrReuseLink(db.m, newLink(u._id));
    await recordView(db.m, link.slug, { bytes: 100, completed: true, countryCode: 'DE' });
    await recordView(db.m, link.slug, { bytes: 100, completed: true });
    await recordView(db.m, 'missing-slug-xxxx', { bytes: 1, completed: true });

    const after = await findLinkBySlug(db.m, link.slug);
    expect(after?.viewCount).toBe(2);
    expect(after?.lastViewedAt).toBeInstanceOf(Date);
    const events = await db.m.viewEvents.find().lean();
    expect(events).toHaveLength(2);
    expect(Object.keys(events[0]!).sort()).toEqual([
      '_id',
      'at',
      'bytes',
      'completed',
      'countryCode',
      'linkId',
    ]);
  });
});
