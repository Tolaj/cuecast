import type { InboxSession, Presence } from '@cuecast/protocol';
import { describe, expect, it } from 'vitest';
import { ShareHost, type WakeMode } from './host';
import type { SenderSignaling } from './signaling';

function fakeSignaling(pushKey: string | null) {
  const calls: { presence: Presence[]; inboxWaits: number[] } = { presence: [], inboxWaits: [] };
  const signaling: SenderSignaling = {
    async presence(p) {
      calls.presence.push(p);
      return { pushKey, heartbeatSeconds: 300 };
    },
    async inbox(_device, _slugs, wait) {
      calls.inboxWaits.push(wait);
      await new Promise((r) => setTimeout(r, wait ? 5 : 0));
      return [] as InboxSession[];
    },
    async offer() {
      return 'ok';
    },
    async waitAnswer() {
      return { state: 'closed' };
    },
    async delivered() {},
    async close() {},
  };
  return { signaling, calls };
}

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const load = async () => null;
const SLUG = 'AbCdEfGh12345678';

describe('ShareHost', () => {
  it('uses push when the browser subscribes, and makes no requests while idle', async () => {
    const { signaling, calls } = fakeSignaling('vapid');
    const modes: WakeMode[] = [];
    const push = { endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } };
    const host = new ShareHost({
      signaling,
      deviceId: 'device-1',
      getRtcConfig: async () => ({}),
      subscribePush: async (key) => (key === 'vapid' ? push : null),
      onModeChange: (m) => modes.push(m),
    });
    host.share(SLUG, load);
    await tick();
    expect(modes).toEqual(['push']);
    expect(calls.presence.at(-1)).toEqual({ deviceId: 'device-1', online: true, push });
    // One immediate check for viewers who arrived earlier, then nothing until a push.
    expect(calls.inboxWaits).toEqual([0]);
    await host.wake();
    expect(calls.inboxWaits).toEqual([0, 0]);

    host.stop();
    await tick(5);
    expect(calls.presence.at(-1)).toEqual({ deviceId: 'device-1', online: false });
  });

  it('long-polls when push is unavailable', async () => {
    const { signaling, calls } = fakeSignaling(null);
    const host = new ShareHost({
      signaling,
      deviceId: 'device-1',
      getRtcConfig: async () => ({}),
      subscribePush: async () => null,
    });
    host.share(SLUG, load);
    await tick(60);
    expect(host.wakeMode).toBe('poll');
    expect(calls.inboxWaits.filter((w) => w === 25).length).toBeGreaterThan(1);
    host.stop();
  });

  it('does not flood the server while a viewer is still being connected', async () => {
    const { signaling } = fakeSignaling(null);
    const skipped: string[][] = [];
    const session = { id: 'session-0123456789', slug: SLUG };
    // A server that answers at once for as long as the session is waiting, ignoring `skip`.
    signaling.inbox = async (_device, _slugs, _wait, skip = []) => {
      skipped.push(skip);
      await new Promise((r) => setTimeout(r, 0));
      return [session];
    };
    const host = new ShareHost({
      signaling,
      deviceId: 'device-1',
      // Never resolves: stands in for slow ICE gathering.
      getRtcConfig: () => new Promise(() => {}),
    });
    host.share(SLUG, load);
    await tick(80);
    expect(skipped.length).toBeLessThanOrEqual(3);
    expect(skipped.at(-1)).toEqual([session.id]);
    host.stop();
  });
});
