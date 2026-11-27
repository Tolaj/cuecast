import { DEFAULT_ICE_SERVERS, rtcConfigSchema } from '@cuecast/protocol';
import { z } from 'zod';

const iceServersFromEnv = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    if (!raw) return DEFAULT_ICE_SERVERS;
    try {
      return rtcConfigSchema.shape.iceServers.parse(JSON.parse(raw));
    } catch {
      ctx.addIssue({ code: 'custom', message: 'ICE_SERVERS must be a JSON array of RTCIceServer' });
      return z.NEVER;
    }
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),
  ICE_SERVERS: iceServersFromEnv,
  MAX_VIEWERS_PER_LINK: z.coerce.number().int().positive().default(20),
  JOIN_RATE_PER_MINUTE: z.coerce.number().int().positive().default(30),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment:\n${details}`);
  }
  return parsed.data;
}
