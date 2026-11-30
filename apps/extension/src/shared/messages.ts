import { captureSourceSchema, markerSchema, meSchema } from '@cuecast/protocol';
import { z } from 'zod';

/**
 * Messages between the extension's contexts. `chrome.runtime.sendMessage` reaches every context,
 * so each message names its `target` and every listener ignores the rest and validates the shape.
 */

const recordingStateSchema = z.enum(['idle', 'starting', 'recording', 'paused', 'stopping']);

/** What the offscreen document reports to the popup, library and badge. */
export const extStateSchema = z.object({
  recording: recordingStateSchema,
  elapsedMs: z.number(),
  markers: z.array(markerSchema),
  agent: z.string().nullable(),
  bridge: z.enum(['unpaired', 'connecting', 'connected', 'unreachable', 'bad-token']),
  hostedLinks: z.number(),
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
    title: z.string().max(200).optional(),
  }),
  z.object({ type: z.literal('rec.pause') }),
  z.object({ type: z.literal('rec.resume') }),
  z.object({ type: z.literal('rec.stop') }),
  z.object({ type: z.literal('rec.discard') }),
  /** For the Cuecast website (through the site bridge): the recordings stored here. */
  z.object({ type: z.literal('site.list') }),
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
  /** Read, or set, the microphone choice the popup and the toolbar share. */
  z.object({ type: z.literal('mic.pref'), on: z.boolean().optional() }),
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
  }),
  /** From the offscreen bridge: an agent asked to record the active tab. */
  z.object({ type: z.literal('tabStreamId') }),
  z.object({ type: z.literal('auth.status') }),
  /** From the site bridge on the Cuecast website, passed on to the offscreen document. */
  z.object({ type: z.literal('site.list') }),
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
  /** Push subscriptions live in the service worker; the offscreen sender asks for one here. */
  z.object({ type: z.literal('push.subscribe'), key: z.string().min(20).max(200) }),
]);
export type BackgroundRequest = z.infer<typeof backgroundRequestSchema>;

/** What the in-page toolbar may ask for. It runs inside other people's pages, so this is all. */
export const toolbarRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello') }),
  z.object({ type: z.literal('mic'), on: z.boolean() }),
  /** `floating`: the controls are already floating, so no controls window is needed. */
  z.object({ type: z.literal('record'), mic: z.boolean(), floating: z.boolean() }),
  z.object({ type: z.literal('floating'), value: z.boolean() }),
  /** Widen the floating window (`open`) or narrow it again. */
  z.object({ type: z.literal('widen'), open: z.boolean(), screenLeft: z.number().int() }),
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
  | { type: 'mic'; mic: boolean; allowed: boolean }
  | { type: 'state'; state: ExtState }
  /** How loud the recorded sound is right now, 0 to 1. */
  | { type: 'level'; level: number }
  /** Recording didn't start. No message: the person closed Chrome's share picker. */
  | { type: 'failed'; message: string | null };

export const levelSchema = z.object({
  target: z.literal('ui'),
  type: z.literal('level'),
  level: z.number().min(0).max(1),
});

export const micPrefSchema = z.object({ mic: z.boolean(), allowed: z.boolean() });

export const authStatusSchema = z.object({ user: meSchema.nullable() });

export type Reply<T = unknown> =
  { ok: true; result: T } | { ok: false; error: string; code?: string };

export type Envelope =
  | ({ target: 'offscreen' } & OffscreenRequest)
  | ({ target: 'background' } & BackgroundRequest)
  | { target: 'ui'; type: 'state'; state: ExtState }
  | { target: 'ui'; type: 'level'; level: number };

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
