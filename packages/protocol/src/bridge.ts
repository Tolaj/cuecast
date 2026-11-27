import { z } from 'zod';
import { markerSchema } from './recording';

/**
 * Local bridge between the `cuecast-mcp` process and a paired Cuecast client (web tab or extension).
 * The MCP server listens on 127.0.0.1; the client connects, proves it holds the pairing token, then
 * answers requests. The MCP server never captures the screen itself.
 */

export const BRIDGE_DEFAULT_PORT = 47800;
/** Pull size for exports. Base64 inflates it ~33%, so frames stay well under BRIDGE_MAX_PAYLOAD. */
export const BRIDGE_EXPORT_CHUNK = 1024 * 1024;
export const BRIDGE_MAX_PAYLOAD = 4 * 1024 * 1024;

export const pairingTokenSchema = z
  .string()
  .regex(/^cc_pair_[A-Za-z0-9_-]{32,64}$/, 'invalid pairing code');

export const captureSourceSchema = z.enum(['tab', 'window', 'screen']);

export const recordingStateSchema = z.enum(['idle', 'starting', 'recording', 'paused', 'stopping']);
export type BridgeRecordingState = z.infer<typeof recordingStateSchema>;

export const recordingSummarySchema = z.object({
  recordingId: z.string(),
  title: z.string(),
  createdAt: z.string(),
  durationMs: z.number(),
  sizeBytes: z.number(),
  mime: z.string(),
  markers: z.array(markerSchema),
  shareUrl: z.string().nullable(),
});
export type RecordingSummary = z.infer<typeof recordingSummarySchema>;

/** Every method the MCP server can call on the client, with params and result schemas. */
export const bridgeMethods = {
  status: {
    params: z.object({}),
    result: z.object({
      client: z.enum(['web', 'extension']),
      state: recordingStateSchema,
      elapsedMs: z.number(),
      markers: z.number(),
      signedIn: z.boolean(),
      userEmail: z.string().nullable(),
      recordings: z.number(),
      /** The page is waiting for the human to click "Choose what to share". */
      awaitingPicker: z.boolean(),
    }),
  },
  start: {
    params: z.object({
      source: captureSourceSchema,
      audio: z.boolean().default(true),
      mic: z.boolean().default(false),
      title: z.string().trim().min(1).max(200).optional(),
      /** Name of the agent, shown in the "started this recording" banner. */
      agent: z.string().max(100).optional(),
    }),
    result: z.object({ state: recordingStateSchema }),
  },
  addMarker: {
    params: z.object({ label: z.string().trim().min(1).max(200) }),
    result: z.object({ atMs: z.number(), label: z.string(), count: z.number() }),
  },
  pause: {
    params: z.object({}),
    result: z.object({ state: recordingStateSchema, elapsedMs: z.number() }),
  },
  resume: {
    params: z.object({}),
    result: z.object({ state: recordingStateSchema, elapsedMs: z.number() }),
  },
  stop: { params: z.object({}), result: recordingSummarySchema },
  list: { params: z.object({}), result: z.object({ recordings: z.array(recordingSummarySchema) }) },
  get: {
    params: z.object({ recordingId: z.string().min(1).max(64) }),
    result: recordingSummarySchema,
  },
  rename: {
    params: z.object({
      recordingId: z.string().min(1).max(64),
      title: z.string().trim().min(1).max(200),
    }),
    result: recordingSummarySchema,
  },
  delete: {
    params: z.object({ recordingId: z.string().min(1).max(64) }),
    result: z.object({ deleted: z.boolean() }),
  },
  /** Pull one chunk of a recording's bytes. */
  read: {
    params: z.object({
      recordingId: z.string().min(1).max(64),
      offset: z.number().int().nonnegative(),
      length: z.number().int().positive().max(BRIDGE_EXPORT_CHUNK),
    }),
    result: z.object({
      data: z.string(),
      eof: z.boolean(),
      size: z.number(),
      mime: z.string(),
      title: z.string(),
    }),
  },
  screenshot: {
    params: z.object({}),
    result: z.object({ pngBase64: z.string(), width: z.number(), height: z.number() }),
  },
  share: {
    params: z.object({ recordingId: z.string().min(1).max(64) }),
    result: z.object({ url: z.string(), slug: z.string() }),
  },
} as const;

export type BridgeMethod = keyof typeof bridgeMethods;
export type BridgeParams<M extends BridgeMethod> = z.input<(typeof bridgeMethods)[M]['params']>;
export type BridgeResult<M extends BridgeMethod> = z.infer<(typeof bridgeMethods)[M]['result']>;
export const bridgeMethodSchema = z.enum(
  Object.keys(bridgeMethods) as [BridgeMethod, ...BridgeMethod[]],
);

/** Errors a client can return; the MCP server turns them into guidance for the agent. */
export const bridgeErrorCode = z.enum([
  'not-recording',
  'already-recording',
  'picker-cancelled',
  'picker-timeout',
  'needs-user-gesture',
  'not-found',
  'not-signed-in',
  'unsupported',
  'bad-request',
  'internal',
]);
export type BridgeErrorCode = z.infer<typeof bridgeErrorCode>;

// ---------- Wire messages ----------

/** Client -> MCP: first message on every connection. */
export const bridgeHelloSchema = z.object({
  type: z.literal('hello'),
  token: pairingTokenSchema,
  client: z.enum(['web', 'extension']),
  version: z.string().max(40),
});

export const bridgeResponseSchema = z.object({
  type: z.literal('response'),
  id: z.number().int(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.object({ code: bridgeErrorCode, message: z.string().max(1000) }).optional(),
});
export type BridgeResponse = z.infer<typeof bridgeResponseSchema>;

export const bridgeClientMessageSchema = z.discriminatedUnion('type', [
  bridgeHelloSchema,
  bridgeResponseSchema,
]);
export type BridgeClientMessage = z.infer<typeof bridgeClientMessageSchema>;

export const bridgeRequestSchema = z.object({
  type: z.literal('request'),
  id: z.number().int(),
  method: bridgeMethodSchema,
  params: z.unknown(),
});
export type BridgeRequest = z.infer<typeof bridgeRequestSchema>;

/** MCP -> client. */
export const bridgeServerMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('welcome'), serverVersion: z.string() }),
  /** Pairing failed or another client replaced this one. The client should not auto-retry on `bad-token`. */
  z.object({ type: z.literal('bye'), reason: z.enum(['bad-token', 'replaced', 'shutdown']) }),
  bridgeRequestSchema,
]);
export type BridgeServerMessage = z.infer<typeof bridgeServerMessageSchema>;
