import { ShareHost, thumbnailDataUrl } from '@cuecast/core';
import {
  DEFAULT_ICE_SERVERS,
  rtcConfigSchema,
  type CreateLink,
  type Link,
} from '@cuecast/protocol';
import { API_ORIGIN, WS_URL } from '../shared/config';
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

export const onSenderChange = (fn: () => void) => {
  onChange = fn;
};
export const hostedCount = () => host?.slugs.length ?? 0;
export const linkForRecording = (id: string) =>
  links.find(
    (l) => l.localRecordingId === id && l.senderDeviceId === deviceId() && l.status === 'active',
  );

let rtc: { config: RTCConfiguration; until: number } | null = null;
async function getRtcConfig(): Promise<RTCConfiguration> {
  if (rtc && Date.now() < rtc.until) return rtc.config;
  try {
    const res = await fetch(`${API_ORIGIN}/rtc-config`, { cache: 'no-store' });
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

function getHost(): ShareHost {
  host ??= new ShareHost({
    wsUrl: WS_URL,
    getRtcConfig,
    // No cookies here: authenticate the socket with a bearer token.
    getAuthToken: getAccessToken,
    onUnauthenticated: async () => !!(await getAccessToken()),
    onStatus: () => onChange(),
    onLinkError: () => void sync(),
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
  if (!want.size) {
    host?.stop();
    host = null;
    onChange();
    return;
  }
  const h = getHost();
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
export const deviceLinks = (): Link[] => links.filter((l) => l.senderDeviceId === deviceId());

export async function setKeepSharing(slug: string, value: boolean): Promise<void> {
  await api(`/links/${slug}`, { method: 'PATCH', json: { keepSharing: value } });
  await sync();
}
