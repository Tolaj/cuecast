import { newSlug } from '@cuecast/protocol';
import { Types } from 'mongoose';
import type { Models, RecordingDoc, SessionDoc, ShareLinkDoc, UserDoc } from './mongo';

type ObjectId = Types.ObjectId;

// ---------- Users ----------

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
  picture?: string | null;
}

export async function upsertGoogleUser(
  m: Models,
  p: GoogleProfile,
  now = new Date(),
): Promise<UserDoc> {
  const user = await m.users
    .findOneAndUpdate(
      { googleSub: p.sub },
      {
        $set: { email: p.email, name: p.name, avatarUrl: p.picture ?? null, lastLoginAt: now },
        $setOnInsert: { googleSub: p.sub, createdAt: now },
      },
      { upsert: true, returnDocument: 'after' },
    )
    .lean<UserDoc>();
  if (!user) throw new Error('user upsert failed');
  return user;
}

export function findUser(m: Models, id: ObjectId): Promise<UserDoc | null> {
  return m.users.findById(id).lean<UserDoc>();
}

/** Deletes the user and everything that belongs to them. Returns the deleted link slugs. */
export async function deleteUserCascade(m: Models, userId: ObjectId): Promise<string[]> {
  const links = await m.shareLinks
    .find({ ownerId: userId }, { _id: 1, slug: 1 })
    .lean<Pick<ShareLinkDoc, '_id' | 'slug'>[]>();
  await Promise.all([
    m.viewEvents.deleteMany({ linkId: { $in: links.map((l) => l._id) } }),
    m.shareLinks.deleteMany({ ownerId: userId }),
    m.recordings.deleteMany({ ownerId: userId }),
    m.sessions.deleteMany({ userId }),
    m.devices.deleteMany({ ownerId: userId }),
    m.signals.deleteMany({ ownerId: userId }),
  ]);
  await m.users.deleteOne({ _id: userId });
  return links.map((l) => l.slug);
}

// ---------- Sessions ----------

export async function createSession(m: Models, s: Omit<SessionDoc, '_id'>): Promise<SessionDoc> {
  const doc = await m.sessions.create({ _id: new Types.ObjectId(), ...s });
  return doc.toObject();
}

/**
 * Atomically consumes a refresh token. Only one caller can win, so a stolen token used in parallel
 * with the real one can't produce two sessions.
 */
export async function consumeSession(
  m: Models,
  tokenHash: string,
  now = new Date(),
): Promise<SessionDoc | null> {
  const doc = await m.sessions.findOneAndDelete({ tokenHash }).lean<SessionDoc>();
  if (!doc || doc.expiresAt <= now) return null;
  return doc;
}

export async function deleteSessionByHash(m: Models, tokenHash: string): Promise<void> {
  await m.sessions.deleteOne({ tokenHash });
}

// ---------- Share links ----------

export type LinkStatus = 'active' | 'revoked' | 'expired';

export function linkStatus(
  link: Pick<ShareLinkDoc, 'revokedAt' | 'expiresAt'>,
  now = new Date(),
): LinkStatus {
  if (link.revokedAt) return 'revoked';
  if (link.expiresAt && link.expiresAt <= now) return 'expired';
  return 'active';
}

export interface NewLink {
  ownerId: ObjectId;
  title: string;
  durationMs: number;
  sizeBytes: number;
  mime: string;
  thumbnail?: string | undefined;
  localRecordingId: string;
  senderDeviceId: string;
  kind?: 'share' | 'device' | undefined;
  allowDownload: boolean;
  keepSharing: boolean;
  expiresAt?: Date | undefined;
}

/**
 * Re-sharing the same recording from the same device returns its existing active link,
 * refreshed with the latest metadata, instead of minting a new URL.
 */
export const activeKeyFor = (
  l: Pick<NewLink, 'ownerId' | 'senderDeviceId' | 'localRecordingId' | 'kind'>,
) =>
  // A device link never takes the place of the link people share.
  `${l.ownerId.toHexString()}:${l.senderDeviceId}:${l.localRecordingId}${l.kind === 'device' ? ':device' : ''}`;

const isDuplicate = (e: unknown, field: string) =>
  (e as { code?: number }).code === 11000 &&
  Object.keys((e as { keyPattern?: object }).keyPattern ?? {}).includes(field);

/**
 * Re-sharing the same recording from the same device returns its existing active link,
 * refreshed with the latest metadata, instead of minting a new URL. Safe under concurrency: the
 * unique `activeKey` index means two simultaneous shares end up with the same link.
 */
export async function createOrReuseLink(
  m: Models,
  input: NewLink,
  now = new Date(),
): Promise<{ link: ShareLinkDoc; created: boolean }> {
  const activeKey = activeKeyFor(input);

  for (let attempt = 0; attempt < 4; attempt++) {
    const existing = await m.shareLinks.findOne({ activeKey }).lean<ShareLinkDoc>();
    if (existing && linkStatus(existing, now) !== 'active') {
      // Expired since it was created: retire it so a fresh link can take its place.
      await m.shareLinks.updateOne({ _id: existing._id, activeKey }, { $unset: { activeKey: '' } });
      continue;
    }
    if (existing) {
      // Keep the owner's expiry and download choice; refresh what describes the recording.
      const { title, durationMs, sizeBytes, mime, thumbnail, keepSharing } = input;
      const updated = await m.shareLinks
        .findByIdAndUpdate(
          existing._id,
          {
            $set: {
              title,
              durationMs,
              sizeBytes,
              mime,
              keepSharing,
              updatedAt: now,
              ...(thumbnail ? { thumbnail } : {}),
            },
          },
          { returnDocument: 'after' },
        )
        .lean<ShareLinkDoc>();
      return { link: updated ?? existing, created: false };
    }

    try {
      const doc = await m.shareLinks.create({
        ...stripUndefined(input),
        activeKey,
        slug: newSlug(),
        viewCount: 0,
        createdAt: now,
        updatedAt: now,
      });
      return { link: doc.toObject(), created: true };
    } catch (e) {
      // Another request created the active link first: loop round and reuse it.
      // A slug collision (~95 bits of entropy) is astronomically unlikely; it just retries too.
      if (!isDuplicate(e, 'activeKey') && !isDuplicate(e, 'slug')) throw e;
    }
  }
  throw new Error('could not create or reuse a link');
}

export function findLinkBySlug(m: Models, slug: string): Promise<ShareLinkDoc | null> {
  return m.shareLinks.findOne({ slug }).lean<ShareLinkDoc>();
}

export function listLinks(m: Models, ownerId: ObjectId): Promise<ShareLinkDoc[]> {
  return m.shareLinks.find({ ownerId }).sort({ createdAt: -1 }).limit(500).lean<ShareLinkDoc[]>();
}

export interface LinkPatch {
  title?: string | undefined;
  allowDownload?: boolean | undefined;
  keepSharing?: boolean | undefined;
  expiresAt?: Date | null | undefined;
}

export function updateLink(
  m: Models,
  ownerId: ObjectId,
  slug: string,
  patch: LinkPatch,
  now = new Date(),
): Promise<ShareLinkDoc | null> {
  const $set: Record<string, unknown> = { updatedAt: now };
  const $unset: Record<string, ''> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) $unset[k] = '';
    else $set[k] = v;
  }
  return m.shareLinks
    .findOneAndUpdate({ ownerId, slug }, Object.keys($unset).length ? { $set, $unset } : { $set }, {
      returnDocument: 'after',
    })
    .lean<ShareLinkDoc>();
}

export function revokeLink(
  m: Models,
  ownerId: ObjectId,
  slug: string,
  now = new Date(),
): Promise<ShareLinkDoc | null> {
  return m.shareLinks
    .findOneAndUpdate(
      { ownerId, slug },
      { $set: { revokedAt: now, keepSharing: false, updatedAt: now }, $unset: { activeKey: '' } },
      { returnDocument: 'after' },
    )
    .lean<ShareLinkDoc>();
}

export async function deleteLink(m: Models, ownerId: ObjectId, slug: string): Promise<boolean> {
  const link = await m.shareLinks.findOneAndDelete({ ownerId, slug }).lean<ShareLinkDoc>();
  if (!link) return false;
  await m.viewEvents.deleteMany({ linkId: link._id });
  return true;
}

// ---------- Views ----------

export async function recordView(
  m: Models,
  slug: string,
  view: { bytes: number; completed: boolean; countryCode?: string | undefined },
  now = new Date(),
): Promise<void> {
  const link = await m.shareLinks
    .findOneAndUpdate(
      // Moving a video between your own devices isn't a view.
      { slug, kind: { $ne: 'device' } },
      { $inc: { viewCount: 1 }, $set: { lastViewedAt: now } },
      { projection: { _id: 1 } },
    )
    .lean<Pick<ShareLinkDoc, '_id'>>();
  if (!link) return;
  await m.viewEvents.create({
    linkId: link._id,
    at: now,
    completed: view.completed,
    bytes: view.bytes,
    ...(view.countryCode ? { countryCode: view.countryCode } : {}),
  });
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

// ---------- Recording records ----------

export interface RecordInput {
  name: string;
  createdAt: number;
  durationMs: number;
  size: number;
  mime: string;
  thumbnail?: string | undefined;
}

/** Adds a device to the recording's holders, creating the record if it is new. */
export async function putRecord(
  m: Models,
  ownerId: ObjectId,
  recordingId: string,
  holder: { deviceId: string; kind: 'web' | 'extension' },
  input: RecordInput,
  now = new Date(),
): Promise<RecordingDoc> {
  const { thumbnail, ...rest } = input;
  const update = (extra: object) =>
    m.recordings
      .findOneAndUpdate(
        { ownerId, recordingId },
        {
          $set: { ...rest, ...(thumbnail ? { thumbnail } : {}), updatedAt: now },
          ...extra,
        },
        { returnDocument: 'after' },
      )
      .lean<RecordingDoc>();
  // Already known and held by this device: refresh the details only.
  const same = await m.recordings
    .findOne({ ownerId, recordingId, 'holders.deviceId': holder.deviceId }, { _id: 1 })
    .lean();
  if (same) return (await update({}))!;
  // Known, held elsewhere: this device now holds a copy too.
  const added = await update({ $push: { holders: holder } });
  if (added) return added;
  try {
    const doc = await m.recordings.create({
      ownerId,
      recordingId,
      ...rest,
      ...(thumbnail ? { thumbnail } : {}),
      holders: [holder],
      updatedAt: now,
    });
    return doc.toObject();
  } catch (e) {
    // Two devices put it at once: the other one won, so add this one to its record.
    if ((e as { code?: number }).code !== 11000) throw e;
    return (await update({ $push: { holders: holder } }))!;
  }
}

export function listRecords(m: Models, ownerId: ObjectId): Promise<RecordingDoc[]> {
  return m.recordings.find({ ownerId }).sort({ createdAt: -1 }).limit(1000).lean<RecordingDoc[]>();
}

export function renameRecord(
  m: Models,
  ownerId: ObjectId,
  recordingId: string,
  name: string,
  now = new Date(),
): Promise<RecordingDoc | null> {
  return m.recordings
    .findOneAndUpdate(
      { ownerId, recordingId },
      { $set: { name, updatedAt: now } },
      { returnDocument: 'after' },
    )
    .lean<RecordingDoc>();
}

/**
 * A holder deleting its own copy leaves the record while other devices still hold the video. A
 * device that doesn't hold it can only ask: the holders delete when they next sync.
 */
export async function removeRecord(
  m: Models,
  ownerId: ObjectId,
  recordingId: string,
  deviceId: string,
  now = new Date(),
): Promise<void> {
  const doc = await m.recordings.findOne({ ownerId, recordingId }).lean<RecordingDoc>();
  if (!doc) return;
  if (!doc.holders.some((h) => h.deviceId === deviceId)) {
    await m.recordings.updateOne(
      { _id: doc._id },
      { $set: { deleteRequested: true, updatedAt: now } },
    );
    return;
  }
  const left = await m.recordings
    .findOneAndUpdate(
      { _id: doc._id },
      { $pull: { holders: { deviceId } }, $set: { updatedAt: now } },
      { returnDocument: 'after' },
    )
    .lean<RecordingDoc>();
  if (left && left.holders.length === 0) await m.recordings.deleteOne({ _id: left._id });
}
