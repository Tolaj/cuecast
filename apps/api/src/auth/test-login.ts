import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { limit, parse, type Ctx } from '../http';
import { completeLogin } from './routes';

/**
 * TEST ONLY. Signs in as a made-up Google user without talking to Google, so e2e tests and local
 * dev can exercise sharing. Registered only when AUTH_TEST_LOGIN is set outside production, and
 * production bundles drop this module entirely (see tsup.config.ts).
 */
const testLoginSchema = z.object({
  email: z.string().email().max(200),
  name: z.string().min(1).max(100).default('Test User'),
});

export function testLoginRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.post('/auth/test-login', limit(ctx.env.RATE_LIMIT_AUTH_PER_MINUTE), async (req, reply) => {
    const { email, name } = parse(testLoginSchema, req.body);
    return completeLogin(ctx, req, reply, { sub: `test:${email}`, email, name, picture: null });
  });
}
