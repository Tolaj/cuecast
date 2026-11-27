import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import type { RtcConfig } from '@cuecast/protocol';
import type { Env } from './env';
import { attachSignaling } from './signaling/ws';
import type { SignalingHub } from './signaling/hub';

export interface App {
  app: FastifyInstance;
  hub: SignalingHub;
}

export async function buildApp(env: Env): Promise<App> {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'test' ? false : { level: env.NODE_ENV === 'production' ? 'info' : 'debug' },
    trustProxy: env.NODE_ENV === 'production',
    bodyLimit: 256 * 1024,
  });

  await app.register(cors, {
    origin: env.WEB_ORIGINS,
    credentials: true,
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
  });

  app.get('/health', async () => ({ ok: true }));

  // Phase 4 mints short-lived TURN credentials here. Until then it serves the configured servers.
  app.get('/rtc-config', async (_req, reply): Promise<RtcConfig> => {
    reply.header('cache-control', 'no-store');
    return { iceServers: env.ICE_SERVERS };
  });

  const signaling = attachSignaling(app.server, env, app.log);
  app.addHook('onClose', async () => signaling.close());

  return { app, hub: signaling.hub };
}
