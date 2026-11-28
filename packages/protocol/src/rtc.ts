import { z } from 'zod';

export const iceServerSchema = z.object({
  urls: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  username: z.string().optional(),
  credential: z.string().optional(),
});

/** Response of `GET /rtc-config`. */
export const rtcConfigSchema = z.object({
  iceServers: z.array(iceServerSchema),
  /** When short-lived TURN credentials stop working (ms since epoch). Clients refetch before then. */
  expiresAt: z.number().optional(),
});
export type RtcConfig = z.infer<typeof rtcConfigSchema>;

export const DEFAULT_ICE_SERVERS: RtcConfig['iceServers'] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];
