import type { InboxSession } from '@cuecast/protocol';
import { describe, expect, it, vi } from 'vitest';
import { ShareHost } from './host';
import type { SenderSignaling } from './signaling';

/** A signaling stub: the first inbox answer lists `waiting`, later ones wait for good. */
function fakeSignaling(waiting: InboxSession[]) {
  const presence = vi.fn(async () => ({ pushKey: null, heartbeatSeconds: 300 }));
  let first = true;
  const inbox = vi.fn(async () => {
    if (first) {
      first = false;
      return waiting;
    }
    return new Promise<InboxSession[]>(() => {});
  });
  const signaling = {
    presence,
    inbox,
    offer: vi.fn(),
    waitAnswer: vi.fn(),
    delivered: vi.fn(),
    close: vi.fn(),
  } as unknown as SenderSignaling;
  return { signaling, presence, inbox };
}

const settle = () => new Promise((r) => setTimeout(r, 30));

describe('ShareHost standby', () => {
  it('stays online with no link to serve, and goes offline when told to stop', async () => {
    const { signaling, presence } = fakeSignaling([]);
    const host = new ShareHost({ signaling, deviceId: 'dev', getRtcConfig: async () => ({}) });
    host.setStandby(true);
    await settle();
    expect(presence).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'dev', online: true }),
    );
    host.setStandby(false);
    await settle();
    expect(presence).toHaveBeenLastCalledWith({ deviceId: 'dev', online: false });
  });

  it('keeps serving other links when standby is turned off, and drops out with the last one', async () => {
    const { signaling, presence } = fakeSignaling([]);
    const host = new ShareHost({ signaling, deviceId: 'dev', getRtcConfig: async () => ({}) });
    host.setStandby(true);
    host.share('SlugOne123456789', async () => null);
    host.setStandby(false);
    await settle();
    expect(presence).not.toHaveBeenCalledWith({ deviceId: 'dev', online: false });
    host.unshare('SlugOne123456789');
    await settle();
    expect(presence).toHaveBeenLastCalledWith({ deviceId: 'dev', online: false });
  });

  it('tells the app about someone waiting on a link it does not know yet', async () => {
    const { signaling } = fakeSignaling([
      { id: 'sess-aaaaaaaaaaaaaaaa', slug: 'PrivateLink12345' },
    ]);
    const onUnknownSlug = vi.fn();
    const host = new ShareHost({
      signaling,
      deviceId: 'dev',
      getRtcConfig: async () => ({}),
      onUnknownSlug,
    });
    host.setStandby(true);
    await settle();
    expect(onUnknownSlug).toHaveBeenCalledTimes(1);
    expect(onUnknownSlug).toHaveBeenCalledWith('PrivateLink12345');
    host.stop();
  });
});
