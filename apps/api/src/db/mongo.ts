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
  /** Unset means `share`. A `device` link is only for the owner's own devices. */
  kind?: 'share' | 'device' | undefined;
  allowDownload: boolean;
  keepSharing: boolean;
  expiresAt?: Date | undefined;
  revokedAt?: Date | undefined;
  viewCount: number;
  lastViewedAt?: Date | undefined;
  createdAt: Date;
  updatedAt: Date;
}

/** What an account knows about a recording. Metadata and a small thumbnail, never the video. */
export interface RecordingDoc {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  recordingId: string;
  name: string;
  createdAt: number;
  durationMs: number;
  size: number;
  mime: string;
  thumbnail?: string | undefined;
  /** Devices that hold the video. */
  holders: { deviceId: string; kind: 'web' | 'extension' }[];
  deleteRequested?: boolean | undefined;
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

/** A browser or extension install that serves a user's links. */
export interface DeviceDoc {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  deviceId: string;
  /** Web Push subscription. Without one the device long-polls its inbox instead. */
  push?: { endpoint: string; keys: { p256dh: string; auth: string } } | undefined;
  /** Last presence call or inbox poll. Unset when the device said it's going away. */
  lastSeenAt?: Date | undefined;
  updatedAt: Date;
}

export type SignalState = 'waiting' | 'offered' | 'answered' | 'closed';

/** One viewer connecting to one link: the offer and answer pass through here, then it's done. */
export interface SignalDoc {
  _id: string;
  slug: string;
  ownerId: Types.ObjectId;
  deviceId: string;
  /** sha256 of the viewer's key. Only the viewer can read the offer or post the answer. */
  keyHash: string;
  state: SignalState;
  offer?: { type: 'offer'; sdp: string } | undefined;
  answer?: { type: 'answer'; sdp: string } | undefined;
  reason?: 'revoked' | 'expired' | 'not-found' | undefined;
  /** The viewer's country from the CDN, for the view count. Never the IP. */
  countryCode?: string | undefined;
  /** The sender reported a completed transfer (counted once). */
  delivered?: boolean | undefined;
  createdAt: Date;
  updatedAt: Date;
}

const DAY = 24 * 3600;
/** Signaling records are only needed for the handshake; keep them a little while for "delivered". */
export const SIGNAL_TTL_SECONDS = 2 * 3600;
export const DEVICE_TTL_SECONDS = 90 * DAY;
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
    kind: { type: String, enum: ['share', 'device'] },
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

const recordingSchema = new Schema<RecordingDoc>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true },
    recordingId: { type: String, required: true, maxlength: 64 },
    name: { type: String, required: true, maxlength: 200 },
    createdAt: { type: Number, required: true },
    durationMs: { type: Number, required: true },
    size: { type: Number, required: true },
    mime: { type: String, required: true },
    thumbnail: { type: String },
    holders: {
      type: [
        new Schema(
          {
            deviceId: { type: String, required: true, maxlength: 64 },
            kind: { type: String, required: true, enum: ['web', 'extension'] },
          },
          { _id: false, strict: 'throw' },
        ),
      ],
      default: [],
    },
    deleteRequested: { type: Boolean },
    updatedAt: { type: Date, required: true },
  },
  { collection: 'recordings', versionKey: false, strict: 'throw' },
);
recordingSchema.index({ ownerId: 1, recordingId: 1 }, { unique: true });
recordingSchema.index({ ownerId: 1, createdAt: -1 });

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

const deviceSchema = new Schema<DeviceDoc>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true },
    deviceId: { type: String, required: true, maxlength: 64 },
    push: {
      type: new Schema(
        {
          endpoint: { type: String, required: true, maxlength: 2000 },
          keys: {
            p256dh: { type: String, required: true, maxlength: 200 },
            auth: { type: String, required: true, maxlength: 100 },
          },
        },
        { _id: false, strict: 'throw' },
      ),
    },
    lastSeenAt: { type: Date },
    // A device nobody has used for 90 days goes away on its own.
    updatedAt: { type: Date, required: true, expires: DEVICE_TTL_SECONDS },
  },
  { collection: 'devices', versionKey: false, strict: 'throw' },
);
deviceSchema.index({ ownerId: 1, deviceId: 1 }, { unique: true });

const signalSchema = new Schema<SignalDoc>(
  {
    _id: { type: String, required: true },
    slug: { type: String, required: true },
    ownerId: { type: Schema.Types.ObjectId, required: true },
    deviceId: { type: String, required: true },
    keyHash: { type: String, required: true },
    state: { type: String, required: true, enum: ['waiting', 'offered', 'answered', 'closed'] },
    offer: { type: { type: String, enum: ['offer'] }, sdp: String },
    answer: { type: { type: String, enum: ['answer'] }, sdp: String },
    reason: { type: String, enum: ['revoked', 'expired', 'not-found'] },
    countryCode: { type: String, maxlength: 2 },
    delivered: { type: Boolean },
    createdAt: { type: Date, required: true, expires: SIGNAL_TTL_SECONDS },
    updatedAt: { type: Date, required: true },
  },
  { collection: 'signals', versionKey: false, strict: 'throw', _id: false },
);
signalSchema.index({ ownerId: 1, deviceId: 1, state: 1 });
signalSchema.index({ slug: 1, state: 1 });

export interface Models {
  users: Model<UserDoc>;
  sessions: Model<SessionDoc>;
  shareLinks: Model<ShareLinkDoc>;
  recordings: Model<RecordingDoc>;
  viewEvents: Model<ViewEventDoc>;
  devices: Model<DeviceDoc>;
  signals: Model<SignalDoc>;
}

export interface Database {
  conn: Connection;
  m: Models;
  close: () => Promise<void>;
}

/**
 * Opens a dedicated connection (not mongoose's global one) so tests can run isolated databases,
 * then builds indexes. Works with an Atlas `mongodb+srv://` URL or a local mongod.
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
    recordings: conn.model<RecordingDoc>('Recording', recordingSchema),
    viewEvents: conn.model<ViewEventDoc>('ViewEvent', viewEventSchema),
    devices: conn.model<DeviceDoc>('Device', deviceSchema),
    signals: conn.model<SignalDoc>('Signal', signalSchema),
  };
  // Idempotent: creates missing indexes, leaves existing ones alone.
  await Promise.all(Object.values(m).map((model: Model<unknown>) => model.createIndexes()));
  return { conn, m, close: () => conn.close() };
}
