import { ShareHost, httpSenderSignaling, thumbnailDataUrl } from '@cuecast/core';
import {
  DEFAULT_ICE_SERVERS,
  pushSubscriptionSchema,
  rtcConfigSchema,
  type CreateLink,
  type Link,
} from '@cuecast/protocol';
import { API_BASE } from '../shared/config';
import { call } from '../shared/messages';
import { api, getAccessToken } from './api';
import { store } from './recording';

/**
 * Hosts the extension's share links: every active, keep-sharing link made from this extension
 * whose recording is still in its storage. The offscreen document stays alive, so links work as
 * long as the browser is open, not just while a tab is.
 */

const DEVICE_KEY = 'cuecast:deviceId';

export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = `ext-${crypto.randomUUID()}`;
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

let links: Link[] = [];
let host: ShareHost | null = null;
let onChange: () => void = () => {};

/** Stay reachable with no link, because other devices may ask for a recording kept here. */
let standby = false;
export function setStandby(on: boolean): void {
  if (on === standby) return;
  standby = on;
  void sync();
}

export const onSenderChange = (fn: () => void) => {
  onChange = fn;
};
export const hostedCount = () => host?.slugs.length ?? 0;
export const linkForRecording = (id: string) =>
  links.find(
    (l) =>
      l.kind === 'share' &&
      l.localRecordingId === id &&
      l.senderDeviceId === deviceId() &&
      l.status === 'active',
  );

let rtc: { config: RTCConfiguration; until: number } | null = null;
async function getRtcConfig(): Promise<RTCConfiguration> {
  if (rtc && Date.now() < rtc.until) return rtc.config;
  try {
    const res = await fetch(`${API_BASE}/rtc-config`, { cache: 'no-store' });
    const { iceServers, expiresAt } = rtcConfigSchema.parse(await res.json());
    rtc = {
      config: { iceServers },
      until: Math.min(Date.now() + 600_000, (expiresAt ?? Infinity) - 300_000),
    };
  } catch {
    rtc = { config: { iceServers: DEFAULT_ICE_SERVERS }, until: Date.now() + 30_000 };
  }
  return rtc.config;
}

// No cookies here: every request carries the worker's bearer token.
const signaling = httpSenderSignaling(async (path, init = {}) => {
  const token = await getAccessToken();
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  return fetch(`${API_BASE}${path}`, { cache: 'no-store', ...init, headers });
});

async function subscribePush(key: string) {
  const sub = await call<unknown>({ target: 'background', type: 'push.subscribe', key });
  const parsed = pushSubscriptionSchema.safeParse(sub);
  return parsed.success ? parsed.data : null;
}

/** A push said a viewer is waiting. */
export const wake = (): Promise<void> => host?.wake() ?? Promise.resolve();

function getHost(): ShareHost {
  host ??= new ShareHost({
    signaling,
    deviceId: deviceId(),
    getRtcConfig,
    subscribePush,
    onUnauthenticated: async () => !!(await getAccessToken()),
    onStatus: () => onChange(),
    onLinkError: () => void sync(),
    // Another of your devices asked for a recording: its private link is new to this one.
    onUnknownSlug: () => void sync().then(() => host?.wake()),
  });
  return host;
}

/** Brings hosting in line with the server's list of this user's links. */
export async function sync(): Promise<void> {
  try {
    links = (await api<{ links: Link[] }>('/links')).links;
  } catch {
    links = [];
  }
  const want = new Map<string, string>();
  for (const l of links) {
    if (l.status !== 'active' || !l.keepSharing || l.senderDeviceId !== deviceId()) continue;
    if (await store.get(l.localRecordingId)) want.set(l.slug, l.localRecordingId);
  }
  if (!want.size && !standby) {
    host?.stop();
    host = null;
    onChange();
    return;
  }
  const h = getHost();
  h.setStandby(standby);
  for (const slug of h.slugs) if (!want.has(slug)) h.unshare(slug);
  for (const [slug, recordingId] of want) {
    if (h.slugs.includes(slug)) continue;
    h.share(slug, async () => {
      const r = await store.get(recordingId);
      const link = links.find((l) => l.slug === slug);
      if (!r || !link) return null;
      return {
        blob: r.blob,
        meta: {
          fingerprint: `${r.id}:${r.size}:${r.createdAt}`,
          ...(r.codecMime ? { codecMime: r.codecMime } : {}),
          name: link.title,
          mime: r.mime,
          durationMs: r.durationMs,
          createdAt: r.createdAt,
          markers: r.markers,
          allowDownload: link.allowDownload,
        },
      };
    });
  }
  onChange();
}

const inflight = new Map<string, Promise<Link>>();

/** Creates (or reuses) the link for a recording and starts hosting it. */
export function shareRecording(recordingId: string): Promise<Link> {
  let p = inflight.get(recordingId);
  if (!p) {
    p = (async () => {
      const rec = await store.get(recordingId);
      if (!rec) throw Object.assign(new Error('Recording not found'), { code: 'not-found' });
      const thumbnail = rec.thumb ? await thumbnailDataUrl(rec.thumb).catch(() => null) : null;
      const body: CreateLink = {
        localRecordingId: rec.id,
        senderDeviceId: deviceId(),
        title: rec.name,
        durationMs: rec.durationMs,
        sizeBytes: rec.size,
        mime: rec.mime,
        keepSharing: true,
        ...(thumbnail ? { thumbnail } : {}),
      };
      const { link } = await api<{ link: Link }>('/links', { method: 'POST', json: body });
      await sync();
      return link;
    })().finally(() => inflight.delete(recordingId));
    inflight.set(recordingId, p);
  }
  return p;
}

/** Links made from this extension, newest first. */
export const deviceLinks = (): Link[] =>
  links.filter((l) => l.kind === 'share' && l.senderDeviceId === deviceId());

export async function setKeepSharing(slug: string, value: boolean): Promise<void> {
  await api(`/links/${slug}`, { method: 'PATCH', json: { keepSharing: value } });
  await sync();
}

/** Keeps the title viewers see in step with a recording's name. */
export async function setLinkTitle(slug: string, title: string): Promise<void> {
  await api(`/links/${slug}`, { method: 'PATCH', json: { title } });
  await sync();
}
