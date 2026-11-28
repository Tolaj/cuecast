import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BRIDGE_DEFAULT_PORT, pairingTokenSchema } from '@cuecast/protocol';
import { z } from 'zod';

/** The Cuecast extension's fixed ID (from the public key in its manifest). */
export const EXTENSION_ORIGIN = 'chrome-extension://bellaghpfgphillbcbooimdnhejkhghp';

/** Origins allowed to connect when nothing else is configured: the web app and the extension. */
export const DEFAULT_ALLOWED_ORIGINS = ['http://localhost:3000', EXTENSION_ORIGIN];

const configSchema = z.object({
  pairingToken: pairingTokenSchema,
  port: z.number().int().min(1024).max(65535).default(BRIDGE_DEFAULT_PORT),
  /** Exact Origin values allowed to connect: the Cuecast web app and the extension. */
  allowedOrigins: z.array(z.string().min(1)).default(DEFAULT_ALLOWED_ORIGINS),
  /** Public URL of the web app, used in instructions shown to the agent. */
  webUrl: z.string().url().default('http://localhost:3000'),
});
export type CuecastConfig = z.infer<typeof configSchema>;

export function cuecastHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.CUECAST_HOME ?? join(homedir(), '.cuecast');
}

export function newPairingToken(): string {
  return `cc_pair_${randomBytes(24).toString('base64url')}`;
}

/**
 * Loads `~/.cuecast/config.json`, creating it with a fresh pairing token on first run.
 * The directory is 0700 and the file 0600: the token is what lets a browser tab drive recording.
 * Environment variables override the file for one run without rewriting it.
 */
export async function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CuecastConfig & { path: string }> {
  const dir = cuecastHome(env);
  const path = join(dir, 'config.json');
  await mkdir(dir, { recursive: true, mode: 0o700 });

  let stored: CuecastConfig | null = null;
  try {
    const parsed = configSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
    if (parsed.success) stored = parsed.data;
  } catch {
    // Missing or unreadable: create a new one below.
  }
  if (!stored) {
    stored = configSchema.parse({ pairingToken: newPairingToken() });
    await writeFile(path, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
  }
  await chmod(path, 0o600).catch(() => {});

  const extraOrigins = (env.CUECAST_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    ...stored,
    port: env.CUECAST_BRIDGE_PORT ? Number(env.CUECAST_BRIDGE_PORT) : stored.port,
    allowedOrigins: [
      ...new Set([
        ...stored.allowedOrigins,
        EXTENSION_ORIGIN,
        // The Web Store build has its own ID; set CUECAST_EXTENSION_ID to allow it.
        ...(env.CUECAST_EXTENSION_ID ? [`chrome-extension://${env.CUECAST_EXTENSION_ID}`] : []),
        // Whatever web app the agent is told to use may always connect.
        new URL(env.CUECAST_WEB_URL ?? stored.webUrl).origin,
        ...extraOrigins,
      ]),
    ],
    webUrl: env.CUECAST_WEB_URL ?? stored.webUrl,
    path,
  };
}
