import { DEFAULT_ICE_SERVERS, rtcConfigSchema } from '@cuecast/protocol';

export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4000/ws';

let rtcConfig: Promise<RTCConfiguration> | null = null;

/** ICE servers from the API, falling back to public STUN if it can't be reached. */
export function getRtcConfig(): Promise<RTCConfiguration> {
  rtcConfig ??= fetch('/api/rtc-config', { cache: 'no-store' })
    .then((r) => r.json())
    .then((json) => rtcConfigSchema.parse(json))
    .catch(() => ({ iceServers: DEFAULT_ICE_SERVERS }));
  return rtcConfig;
}

export const linkFor = (slug: string): string => `${window.location.origin}/v/${slug}`;
