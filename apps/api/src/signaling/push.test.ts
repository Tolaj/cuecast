import { generateVAPIDKeys } from 'web-push';
import { describe, expect, it } from 'vitest';
import { createPushSender } from './push';

describe('push sender', () => {
  const log = { warn: () => {} };

  it('is disabled without VAPID keys', async () => {
    const push = createPushSender({ subject: 'mailto:a@b.c' }, log);
    expect(push.publicKey).toBeNull();
  });

  it('accepts generated keys and reports unreachable endpoints as failed', async () => {
    const keys = generateVAPIDKeys();
    const push = createPushSender({ ...keys, subject: 'mailto:push@localhost.invalid' }, log);
    expect(push.publicKey).toBe(keys.publicKey);
    const p256dh =
      'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
    const result = await push.send(
      { endpoint: 'https://127.0.0.1:9/push', keys: { p256dh, auth: 'tBHItJI5svbpez7KI4CCXg' } },
      { type: 'viewer', slug: 'AbCdEfGh12345678', sessionId: 's'.repeat(22), title: 'Demo' },
    );
    expect(result).toBe('failed');
  });
});
