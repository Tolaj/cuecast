import mongoose, { Schema, type Connection, type Model, type Types } from 'mongoose';

// Metadata only. Video bytes, IP addresses and viewers' user agents are never stored.

export interface UserDoc {
  _id: Types.ObjectId;
  googleSub: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  createdAt: Date;
  lastLoginAt: Date;
}

export interface SessionDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /** sha256 of the refresh token. The token itself only exists on the client. */
  tokenHash: string;
  /** The signed-in user's own browser, truncated, so they can recognise their sessions. */
  userAgent: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface ShareLinkDoc {
  _id: Types.ObjectId;
  slug: string;
  ownerId: Types.ObjectId;
  title: string;
  durationMs: number;
  sizeBytes: number;
  mime: string;
  thumbnail?: string | undefined;
  localRecordingId: string;
  /**
   * "owner:device:recording" while the link is the active one for that recording, unset once it's
   * revoked or found expired. A unique sparse index on it makes concurrent shares reuse one link.
   */
  activeKey?: string | undefined;
  senderDeviceId: string;
  allowDownload: boolean;
  keepSharing: boolean;
  expiresAt?: Date | undefined;
  revokedAt?: Date | undefined;
  viewCount: number;
  lastViewedAt?: Date | undefined;
  createdAt: Date;
  updatedAt: Date;
}

export interface ViewEventDoc {
  _id: Types.ObjectId;
  linkId: Types.ObjectId;
  at: Date;
  completed: boolean;
  bytes: number;
  countryCode?: string | undefined;
}

const DAY = 24 * 3600;
/** Links stay readable as "expired" for this long after expiry, then MongoDB's TTL monitor deletes them. */
export const EXPIRED_LINK_RETENTION_SECONDS = 30 * DAY;
export const VIEW_EVENT_TTL_SECONDS = 90 * DAY;

const userSchema = new Schema<UserDoc>(
  {
    googleSub: { type: String, required: true, unique: true },
    email: { type: String, required: true },
    name: { type: String, required: true },
    avatarUrl: { type: String, default: null },
    createdAt: { type: Date, required: true },
    lastLoginAt: { type: Date, required: true },
  },
  { collection: 'users', versionKey: false, strict: 'throw' },
);

const sessionSchema = new Schema<SessionDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    userAgent: { type: String, default: '' },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { collection: 'sessions', versionKey: false, strict: 'throw' },
);

const shareLinkSchema = new Schema<ShareLinkDoc>(
  {
    slug: { type: String, required: true, unique: true },
    ownerId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, required: true, maxlength: 200 },
    durationMs: { type: Number, required: true },
    sizeBytes: { type: Number, required: true },
    mime: { type: String, required: true },
    thumbnail: { type: String },
    localRecordingId: { type: String, required: true },
    activeKey: { type: String, unique: true, sparse: true },
    senderDeviceId: { type: String, required: true },
    allowDownload: { type: Boolean, default: true },
    keepSharing: { type: Boolean, default: true },
    // TTL with an offset: an expired link answers "expired" for 30 days, then disappears.
    expiresAt: { type: Date, expires: EXPIRED_LINK_RETENTION_SECONDS },
    revokedAt: { type: Date },
    viewCount: { type: Number, default: 0 },
    lastViewedAt: { type: Date },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: 'shareLinks', versionKey: false, strict: 'throw' },
);
shareLinkSchema.index({ ownerId: 1, createdAt: -1 });
shareLinkSchema.index({ ownerId: 1, senderDeviceId: 1, localRecordingId: 1 });

const viewEventSchema = new Schema<ViewEventDoc>(
  {
    linkId: { type: Schema.Types.ObjectId, required: true },
    at: { type: Date, required: true, expires: VIEW_EVENT_TTL_SECONDS },
    completed: { type: Boolean, required: true },
    bytes: { type: Number, required: true },
    countryCode: { type: String, maxlength: 2 },
  },
  { collection: 'viewEvents', versionKey: false, strict: 'throw' },
);
viewEventSchema.index({ linkId: 1, at: -1 });

export interface Models {
  users: Model<UserDoc>;
  sessions: Model<SessionDoc>;
  shareLinks: Model<ShareLinkDoc>;
  viewEvents: Model<ViewEventDoc>;
}

export interface Database {
  conn: Connection;
  m: Models;
  close: () => Promise<void>;
}

/**
 * Opens a dedicated connection (not mongoose's global one) so tests can run isolated databases,
 * then builds indexes. Works with a local mongod, Docker, or an Atlas `mongodb+srv://` URL.
 */
export async function connectDatabase(url: string, dbName: string): Promise<Database> {
  const conn = mongoose.createConnection(url, {
    dbName,
    serverSelectionTimeoutMS: 8000,
    autoIndex: false,
  });
  await conn.asPromise();
  const m: Models = {
    users: conn.model<UserDoc>('User', userSchema),
    sessions: conn.model<SessionDoc>('Session', sessionSchema),
    shareLinks: conn.model<ShareLinkDoc>('ShareLink', shareLinkSchema),
    viewEvents: conn.model<ViewEventDoc>('ViewEvent', viewEventSchema),
  };
  // Idempotent: creates missing indexes, leaves existing ones alone.
  await Promise.all(Object.values(m).map((model: Model<unknown>) => model.createIndexes()));
  return { conn, m, close: () => conn.close() };
}
