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

const csv = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  );

const bool = z
  .enum(['0', '1', 'true', 'false', ''])
  .default('')
  .transform((v) => v === '1' || v === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /** Public URL of the web app. Share links are built from it. */
    WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
    /** Extra origins allowed for CORS, e.g. chrome-extension://<id>. */
    EXTRA_ORIGINS: csv,

    MONGODB_URL: z.string().default('mongodb://localhost:27017'),
    MONGODB_DB: z.string().default('cuecast'),

    /** HS256 secret for access tokens. */
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    /** Google OAuth client ID shared by the web app and the extension. */
    GOOGLE_CLIENT_ID: z.string().default(''),
    /** More client IDs to accept, comma-separated (e.g. a separate extension client). */
    GOOGLE_CLIENT_IDS: csv,

    /** Path the browser uses to reach the API: it runs inside the web app at /api. */
    COOKIE_PATH_PREFIX: z.string().default('/api'),
    /** Parent domain for cookies, e.g. ".cuecast.app". Unset (the default) for host-only cookies. */
    COOKIE_DOMAIN: z.string().optional(),
    /** Defaults to on whenever WEB_ORIGIN is https. */
    COOKIE_SECURE: z.enum(['0', '1', 'true', 'false', '']).default(''),

    /** Web Push (VAPID) keys. Without them senders poll for viewers instead of being woken. */
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    /** Contact for push services: a mailto: or https: URL. Defaults to WEB_ORIGIN. */
    VAPID_SUBJECT: z.string().optional(),

    ICE_SERVERS: iceServersFromEnv,
    /** Cloudflare Realtime TURN key. When both are set, /rtc-config mints short-lived credentials. */
    CLOUDFLARE_TURN_KEY_ID: z.string().optional(),
    CLOUDFLARE_TURN_API_TOKEN: z.string().optional(),
    TURN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(172800)
      .default(4 * 3600),

    /** Requests per minute per IP. Auth and TURN minting get tighter buckets. */
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
    RATE_LIMIT_AUTH_PER_MINUTE: z.coerce.number().int().positive().default(20),
    RATE_LIMIT_RTC_PER_MINUTE: z.coerce.number().int().positive().default(30),
    RATE_LIMIT_LINKS_PER_MINUTE: z.coerce.number().int().positive().default(60),

    MAX_VIEWERS_PER_LINK: z.coerce.number().int().positive().default(20),
    JOIN_RATE_PER_MINUTE: z.coerce.number().int().positive().default(30),

    /** Enables POST /auth/test-login. Never allowed in production. */
    AUTH_TEST_LOGIN: bool,
  })
  .transform((e) => ({
    ...e,
    COOKIE_SECURE:
      e.COOKIE_SECURE === ''
        ? e.WEB_ORIGIN.startsWith('https:')
        : e.COOKIE_SECURE === '1' || e.COOKIE_SECURE === 'true',
    GOOGLE_CLIENT_IDS: [...new Set([e.GOOGLE_CLIENT_ID, ...e.GOOGLE_CLIENT_IDS].filter(Boolean))],
    ALLOWED_ORIGINS: [new URL(e.WEB_ORIGIN).origin, ...e.EXTRA_ORIGINS],
  }))
  .superRefine((e, ctx) => {
    if (e.NODE_ENV === 'production' && e.AUTH_TEST_LOGIN) {
      ctx.addIssue({
        code: 'custom',
        message: 'AUTH_TEST_LOGIN must not be enabled in production',
      });
    }
    if (e.NODE_ENV === 'production' && !e.COOKIE_SECURE) {
      ctx.addIssue({ code: 'custom', message: 'COOKIE_SECURE must be enabled in production' });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment:\n${details}`);
  }
  return parsed.data;
}
