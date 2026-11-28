import { DEFAULT_ICE_SERVERS, rtcConfigSchema } from '@cuecast/protocol';

export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4000/ws';

let cached: { config: Promise<RTCConfiguration>; until: number } | null = null;

/** STUN-only answers are reused for this long; TURN answers until 5 minutes before they expire. */
const STUN_REUSE_MS = 10 * 60_000;
const EXPIRY_MARGIN_MS = 5 * 60_000;

/**
 * ICE servers from the API, falling back to public STUN if it can't be reached. TURN credentials
 * are short-lived, so the answer is refetched before they expire instead of being kept forever.
 */
export function getRtcConfig(): Promise<RTCConfiguration> {
  if (cached && Date.now() < cached.until) return cached.config;
  const entry = {
    until: Date.now() + STUN_REUSE_MS,
    config: Promise.resolve<RTCConfiguration>({}),
  };
  entry.config = fetch('/api/rtc-config', { cache: 'no-store' })
    .then((r) => r.json())
    .then((json) => {
      const { iceServers, expiresAt } = rtcConfigSchema.parse(json);
      if (expiresAt) entry.until = Math.min(entry.until, expiresAt - EXPIRY_MARGIN_MS);
      return { iceServers };
    })
    .catch(() => {
      entry.until = Date.now() + 30_000;
      return { iceServers: DEFAULT_ICE_SERVERS };
    });
  cached = entry;
  return entry.config;
}

export const linkFor = (slug: string): string => `${window.location.origin}/v/${slug}`;
