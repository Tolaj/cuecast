import { captureSourceSchema, markerSchema, meSchema } from '@cuecast/protocol';
import { z } from 'zod';

/**
 * Messages between the extension's contexts. `chrome.runtime.sendMessage` reaches every context,
 * so each message names its `target` and every listener ignores the rest and validates the shape.
 */

const recordingStateSchema = z.enum(['idle', 'starting', 'recording', 'paused', 'stopping']);
const sourceSchema = z.enum(['mic', 'camera', 'system']);
const sourcesSchema = z.object({
  mic: z.boolean().nullable(),
  camera: z.boolean().nullable(),
  system: z.boolean().nullable(),
});
const resolutionSchema = z.enum(['original', '1080p', '720p']);
const frameRateSchema = z.union([z.literal(30), z.literal(60)]);
const qualitySchema = z.object({ resolution: resolutionSchema, frameRate: frameRateSchema });
const deviceIdSchema = z.string().max(500);
/** Where the camera's circle is: a share of the room it has to move in, on both axes. */
const positionSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** Its diameter as a share of the picture's shorter side. */
  size: z.number().positive().max(1).optional(),
});
/** Where a page showed the circle before recording, so the video starts with it just there. */
const pageSpotSchema = z.object({
  circle: z.object({ left: z.number(), top: z.number(), size: z.number().positive() }),
  view: z.object({
    innerWidth: z.number().positive(),
    innerHeight: z.number().positive(),
    outerWidth: z.number().positive(),
    outerHeight: z.number().positive(),
    screenX: z.number(),
    screenY: z.number(),
    screen: z.object({
      width: z.number().positive(),
      height: z.number().positive(),
      availLeft: z.number().optional(),
    }),
  }),
});

/** What to record with, as chosen on the toolbar. */
export const recPrefsSchema = z.object({
  mic: z.boolean(),
  micDeviceId: deviceIdSchema.nullable(),
  camera: z.boolean(),
  /** Where the camera was last put. */
  cameraPosition: positionSchema,
  systemAudio: z.boolean(),
  resolution: resolutionSchema,
  frameRate: frameRateSchema,
});
export type RecPrefs = z.infer<typeof recPrefsSchema>;

export const setupSchema = z.object({
  prefs: recPrefsSchema,
  /** What Chrome has already allowed the extension to use. */
  allowed: z.object({ mic: z.boolean(), camera: z.boolean() }),
  microphones: z.array(z.object({ id: z.string(), label: z.string() })),
});
export type Setup = z.infer<typeof setupSchema>;

/** What the offscreen document reports to the popup, library and badge. */
export const extStateSchema = z.object({
  recording: recordingStateSchema,
  elapsedMs: z.number(),
  markers: z.array(markerSchema),
  agent: z.string().nullable(),
  bridge: z.enum(['unpaired', 'connecting', 'connected', 'unreachable', 'bad-token']),
  hostedLinks: z.number(),
  /** The running recording's microphone, camera and shared sound. */
  sources: sourcesSchema.optional(),
  /** The recorded picture's size and what is captured, while recording. */
  picture: z
    .object({ width: z.number(), height: z.number(), surface: z.string().nullable() })
    .nullable()
    .optional(),
  cameraPosition: positionSchema.optional(),
});
export type ExtState = z.infer<typeof extStateSchema>;

export const offscreenRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('rec.start'),
    /** Preselects a tab of Chrome's share picker. Without it, Chrome decides. */
    source: captureSourceSchema.optional(),
    /** From tabCapture (`tab`) or desktopCapture (`desktop`). Without one, getDisplayMedia is tried. */
    streamId: z.string().optional(),
    streamKind: z.enum(['tab', 'desktop']).optional(),
    /** desktopCapture says whether the user ticked "Share audio". */
    canRequestAudio: z.boolean().optional(),
    audio: z.boolean(),
    mic: z.boolean(),
    /** Microphone and quality default to the saved choices. The camera is off unless asked for. */
    micDeviceId: deviceIdSchema.optional(),
    camera: z.boolean().optional(),
    /** From the toolbar: where its preview circle was, and the page's zoom. */
    spot: pageSpotSchema.optional(),
    zoom: z.number().positive().optional(),
    quality: qualitySchema.optional(),
    title: z.string().max(200).optional(),
  }),
  z.object({ type: z.literal('rec.source'), source: sourceSchema, on: z.boolean() }),
  /** The camera's circle was dragged: the recording and the saved choice follow. */
  z.object({ type: z.literal('camera.position'), position: positionSchema }),
  /** A viewer's offer to receive the camera live; the reply is the answer to it. */
  z.object({
    type: z.literal('camera.feed'),
    id: z.string().min(1).max(40),
    offer: z.string().max(30_000),
  }),
  z.object({ type: z.literal('camera.feed.stop'), id: z.string().min(1).max(40) }),
  /** Someone shows the camera being recorded: send its pictures for a few seconds from now. */
  z.object({ type: z.literal('face.watch') }),
  /** Small pictures of the screen being recorded, for a few seconds from now. */
  z.object({ type: z.literal('screen.preview') }),
  /** Camera pictures for the toolbar's preview. */
  z.object({ type: z.literal('preview'), on: z.boolean() }),
  z.object({ type: z.literal('rec.pause') }),
  z.object({ type: z.literal('rec.resume') }),
  z.object({ type: z.literal('rec.stop') }),
  z.object({ type: z.literal('rec.discard') }),
  /** For the Cuecast website (through the site bridge): the recordings stored here. */
  z.object({ type: z.literal('site.list') }),
  z.object({
    type: z.literal('site.rename'),
    id: z.string().min(1).max(64),
    name: z.string().trim().min(1).max(200),
  }),
  z.object({ type: z.literal('site.delete'), id: z.string().min(1).max(64) }),
  /** Makes (or reuses) the link for a recording. The extension has to be signed in. */
  z.object({ type: z.literal('site.share'), id: z.string().min(1).max(64) }),
  /** For the library page: how many earlier recordings wait for a yes or no, and the answer. */
  z.object({ type: z.literal('records.status') }),
  z.object({ type: z.literal('records.earlier'), answer: z.enum(['yes', 'no']) }),
  /** For the website: part of one recording's video, base64. */
  z.object({
    type: z.literal('site.chunk'),
    id: z.string().min(1).max(64),
    offset: z.number().int().nonnegative(),
    length: z
      .number()
      .int()
      .positive()
      .max(4 * 1024 * 1024),
  }),
  z.object({ type: z.literal('rec.marker'), label: z.string().max(200).optional() }),
  z.object({ type: z.literal('state') }),
  /** Read, and maybe change, the choices of what to record with. */
  z.object({ type: z.literal('prefs'), set: recPrefsSchema.partial().optional() }),
  z.object({ type: z.literal('share'), recordingId: z.string().min(1).max(64) }),
  /** Re-read links and hosting after sign-in, sign-out or a library change. */
  z.object({ type: z.literal('sync') }),
  /** A push said a viewer is waiting: check the signaling inbox now. */
  z.object({ type: z.literal('signal.wake') }),
  z.object({ type: z.literal('bridge.pair'), code: z.string().max(200), port: z.number().int() }),
  z.object({ type: z.literal('bridge.unpair') }),
  /** This device's links, for the library page. */
  z.object({ type: z.literal('links') }),
  z.object({
    type: z.literal('link.keepSharing'),
    slug: z.string().min(14).max(64),
    value: z.boolean(),
  }),
  /** E2E builds only: store `size` deterministic bytes as a recording. */
  z.object({
    type: z.literal('e2e.seed'),
    size: z
      .number()
      .int()
      .positive()
      .max(200 * 1024 * 1024),
    name: z.string().max(200),
  }),
]);
export type OffscreenRequest = z.infer<typeof offscreenRequestSchema>;

export const backgroundRequestSchema = z.discriminatedUnion('type', [
  /** From the popup: record. For tabs, the worker gets a tabCapture stream id (no picker). */
  z.object({
    type: z.literal('record'),
    source: captureSourceSchema,
    tabId: z.number().int().optional(),
    audio: z.boolean(),
    mic: z.boolean(),
    camera: z.boolean().optional(),
    quality: qualitySchema.optional(),
  }),
  /** From the offscreen bridge: an agent asked to record the active tab. */
  z.object({ type: z.literal('tabStreamId') }),
  z.object({ type: z.literal('auth.status') }),
  /** From the site bridge on the Cuecast website, passed on to the offscreen document. */
  z.object({ type: z.literal('site.list') }),
  z.object({
    type: z.literal('site.rename'),
    id: z.string().min(1).max(64),
    name: z.string().trim().min(1).max(200),
  }),
  z.object({ type: z.literal('site.delete'), id: z.string().min(1).max(64) }),
  z.object({ type: z.literal('site.share'), id: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('site.chunk'),
    id: z.string().min(1).max(64),
    offset: z.number().int().nonnegative(),
    length: z
      .number()
      .int()
      .positive()
      .max(4 * 1024 * 1024),
  }),
  z.object({ type: z.literal('auth.signIn') }),
  z.object({ type: z.literal('auth.testSignIn'), email: z.string().email() }),
  z.object({ type: z.literal('auth.signOut') }),
  /** A valid access token for the API, refreshed if needed. Null when signed out. */
  z.object({ type: z.literal('auth.token') }),
  z.object({ type: z.literal('ensureOffscreen') }),
  /** E2E builds only: do what clicking the extension icon does on a tab. */
  z.object({ type: z.literal('e2e.toolbar'), tabId: z.number().int() }),
  /** From the permission window, as it closes: Chrome just said yes. */
  z.object({ type: z.literal('permission.granted'), device: z.enum(['mic', 'camera']) }),
  /** Push subscriptions live in the service worker; the offscreen sender asks for one here. */
  z.object({ type: z.literal('push.subscribe'), key: z.string().min(20).max(200) }),
]);
export type BackgroundRequest = z.infer<typeof backgroundRequestSchema>;

/** What the in-page toolbar may ask for. It runs inside other people's pages, so this is all. */
export const toolbarRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello') }),
  z.object({ type: z.literal('prefs'), set: recPrefsSchema.partial() }),
  /** Opens the page where Chrome asks for the microphone or the camera. */
  z.object({ type: z.literal('allow'), device: z.enum(['mic', 'camera']) }),
  /** `floating`: the controls are already floating, so no controls window is needed. */
  z.object({ type: z.literal('record'), floating: z.boolean(), spot: pageSpotSchema }),
  z.object({ type: z.literal('floating'), value: z.boolean() }),
  /** Grow the floating window for its second row, or shrink it again. */
  z.object({
    type: z.literal('resize'),
    height: z.number().int().min(40).max(400),
    down: z.boolean(),
  }),
  z.object({ type: z.literal('source'), source: sourceSchema, on: z.boolean() }),
  z.object({ type: z.literal('camera-position'), position: positionSchema }),
  /** The toolbar wants the camera live, or has stopped showing it. */
  z.object({
    type: z.literal('feed'),
    id: z.string().min(1).max(40),
    offer: z.string().max(30_000),
  }),
  z.object({ type: z.literal('feed-stop'), id: z.string().min(1).max(40) }),
  /** The toolbar shows your face without a live video: send still pictures for a while. */
  z.object({ type: z.literal('face') }),
  /** The floating controls show the recorded screen: keep its pictures coming. */
  z.object({ type: z.literal('screen') }),
  /** The toolbar shows, or stops showing, the camera preview. */
  z.object({ type: z.literal('preview'), on: z.boolean() }),
  z.object({
    type: z.literal('control'),
    action: z.enum(['pause', 'resume', 'marker', 'stop', 'discard']),
  }),
  z.object({ type: z.literal('library') }),
  /** Keeps the service worker awake while the controls float. */
  z.object({ type: z.literal('ping') }),
]);
export type ToolbarRequest = z.infer<typeof toolbarRequestSchema>;

export type ToolbarEvent =
  | { type: 'setup'; setup: Setup }
  /** One picture of the camera, a base64 JPEG: the preview, or the camera being recorded. */
  | { type: 'frame'; data: string }
  /** Chrome said yes in the permission window. Whether it lasts shows once that has closed. */
  | { type: 'granted'; device: 'mic' | 'camera' }
  /** Whether a switch on the floating controls took effect. */
  | { type: 'source-result'; source: 'mic' | 'camera' | 'system'; ok: boolean }
  /** The camera couldn't be opened for the preview. */
  | { type: 'preview-failed' }
  | { type: 'state'; state: ExtState }
  /** The answer to a `feed` offer, or null if the camera can't be sent. */
  | { type: 'feed-answer'; id: string; answer: string | null }
  /** Whether the toolbar's own browser window has the keyboard, while recording. */
  | { type: 'focus'; value: boolean }
  /** One small picture of the screen being recorded, a base64 JPEG. */
  | { type: 'screen'; data: string }
  /** The page's zoom, while recording. */
  | { type: 'zoom'; value: number }
  /** How loud the recorded sound is right now, 0 to 1. */
  | { type: 'level'; level: number }
  /** Recording didn't start. No message: the person closed Chrome's share picker. */
  | { type: 'failed'; message: string | null };

export const frameSchema = z.object({
  target: z.literal('ui'),
  type: z.literal('frame'),
  data: z.string().max(400_000),
});

export const screenSchema = z.object({
  target: z.literal('ui'),
  type: z.literal('screen'),
  data: z.string().max(400_000),
});

export const levelSchema = z.object({
  target: z.literal('ui'),
  type: z.literal('level'),
  level: z.number().min(0).max(1),
});

export const authStatusSchema = z.object({ user: meSchema.nullable() });

export type Reply<T = unknown> =
  { ok: true; result: T } | { ok: false; error: string; code?: string };

export type Envelope =
  | ({ target: 'offscreen' } & OffscreenRequest)
  | ({ target: 'background' } & BackgroundRequest)
  | { target: 'ui'; type: 'state'; state: ExtState }
  | { target: 'ui'; type: 'level'; level: number }
  | { target: 'ui'; type: 'frame'; data: string }
  | { target: 'ui'; type: 'screen'; data: string };

/** Sends to one context and unwraps the reply, throwing on errors. */
export async function call<T>(msg: Envelope): Promise<T> {
  const reply = (await chrome.runtime.sendMessage(msg)) as Reply<T> | undefined;
  if (!reply) throw new Error('No response from the extension');
  if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.code });
  return reply.result;
}

/** True for a content script; false for the extension's own pages and worker. */
export const isFromWebPage = (sender: chrome.runtime.MessageSender): boolean =>
  !!sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(''));

/**
 * Wires a validated handler for one target. Returning true keeps the channel open for the async
 * reply, which Chrome requires.
 */
export function listen<S extends z.ZodType>(
  target: 'offscreen' | 'background',
  schema: S,
  handler: (msg: z.infer<S>, sender: chrome.runtime.MessageSender) => Promise<unknown>,
  /** Message types a content script (running in a web page) may send. None unless listed. */
  fromPages: readonly string[] = [],
): void {
  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (!raw || typeof raw !== 'object' || (raw as { target?: string }).target !== target)
      return false;
    // Only our own extension's pages and worker may talk to us.
    if (sender.id !== chrome.runtime.id) return false;
    // Content scripts share a process with the page they run in, so they get very little.
    if (isFromWebPage(sender) && !fromPages.includes((raw as { type?: string }).type ?? ''))
      return false;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      sendResponse({ ok: false, error: 'Invalid message' } satisfies Reply);
      return false;
    }
    handler(parsed.data, sender)
      .then((result) => sendResponse({ ok: true, result } satisfies Reply))
      .catch((e: Error & { code?: string }) =>
        sendResponse({
          ok: false,
          error: e.message,
          ...(e.code ? { code: e.code } : {}),
        } satisfies Reply),
      );
    return true;
  });
}
