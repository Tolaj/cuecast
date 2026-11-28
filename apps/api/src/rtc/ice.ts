import { iceServerSchema, type RtcConfig } from '@cuecast/protocol';
import { z } from 'zod';
import type { Env } from '../env';

interface Logger {
  warn(obj: object, msg: string): void;
}

// Cloudflare has returned both a single object and an array here; accept either.
const cloudflareResponse = z.object({
  iceServers: z.union([iceServerSchema, z.array(iceServerSchema)]),
});

/**
 * ICE servers for WebRTC. With Cloudflare TURN configured it mints short-lived credentials
 * server-side (the API token never reaches browsers) and shares them until half their life is
 * gone. Without it, or if Cloudflare fails, it serves the configured STUN servers so direct
 * connections still work.
 */
export class IceServerProvider {
  private cached: RtcConfig | null = null;
  private refreshAt = 0;
  private inflight: Promise<RtcConfig> | null = null;

  constructor(
    private readonly env: Env,
    private readonly log: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  get turnEnabled(): boolean {
    return !!(this.env.CLOUDFLARE_TURN_KEY_ID && this.env.CLOUDFLARE_TURN_API_TOKEN);
  }

  async get(): Promise<RtcConfig> {
    if (!this.turnEnabled) return { iceServers: this.env.ICE_SERVERS };
    if (this.cached && this.now() < this.refreshAt) return this.cached;
    this.inflight ??= this.mint().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async mint(): Promise<RtcConfig> {
    const ttl = this.env.TURN_TTL_SECONDS;
    try {
      const res = await this.fetchImpl(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(
          this.env.CLOUDFLARE_TURN_KEY_ID!,
        )}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.env.CLOUDFLARE_TURN_API_TOKEN}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ ttl }),
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!res.ok) throw new Error(`Cloudflare TURN returned ${res.status}`);
      const parsed = cloudflareResponse.parse(await res.json());
      const turn = Array.isArray(parsed.iceServers) ? parsed.iceServers : [parsed.iceServers];
      const start = this.now();
      const config: RtcConfig = {
        // STUN first so direct paths are tried before relaying through TURN.
        iceServers: [...this.env.ICE_SERVERS, ...turn],
        expiresAt: start + ttl * 1000,
      };
      this.cached = config;
      this.refreshAt = start + (ttl * 1000) / 2;
      return config;
    } catch (err) {
      this.log.warn({ err }, 'could not mint TURN credentials; serving STUN only');
      // Serve a still-valid cached set if we have one, else STUN, and retry soon.
      if (this.cached && this.cached.expiresAt && this.cached.expiresAt > this.now() + 60_000)
        return this.cached;
      this.refreshAt = this.now() + 30_000;
      return { iceServers: this.env.ICE_SERVERS };
    }
  }
}
