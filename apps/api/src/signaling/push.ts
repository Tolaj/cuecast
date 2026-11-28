import type { PushPayload } from '@cuecast/protocol';
import { sendNotification } from 'web-push';

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Sends Web Push messages. `gone` means the subscription is dead and should be forgotten. */
export interface PushSender {
  readonly publicKey: string | null;
  send(target: PushTarget, payload: PushPayload): Promise<'sent' | 'gone' | 'failed'>;
}

/** Push is optional: without VAPID keys, senders long-poll their inbox instead. */
export function createPushSender(
  keys: { publicKey?: string | undefined; privateKey?: string | undefined; subject: string },
  log: { warn: (obj: object, msg: string) => void },
): PushSender {
  if (!keys.publicKey || !keys.privateKey) {
    return { publicKey: null, send: async () => 'failed' };
  }
  const vapidDetails = {
    subject: keys.subject,
    publicKey: keys.publicKey,
    privateKey: keys.privateKey,
  };
  return {
    publicKey: keys.publicKey,
    async send(target, payload) {
      try {
        // A viewer is waiting right now: deliver fast or not at all.
        await sendNotification(target, JSON.stringify(payload), {
          vapidDetails,
          TTL: 60,
          urgency: 'high',
          timeout: 4000,
        });
        return 'sent';
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return 'gone';
        log.warn({ status }, 'push failed');
        return 'failed';
      }
    },
  };
}
