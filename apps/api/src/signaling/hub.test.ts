import type { ServerMessage } from '@cuecast/protocol';
import { describe, expect, it, vi } from 'vitest';
import { SignalingHub, type Conn, type LinkAccess } from './hub';
import { RateLimiter } from './rate-limit';

const SLUG = 'AbCdEfGh12345678';
const OTHER = 'ZyXwVuTs98765432';

type TestConn = Conn & { inbox: ServerMessage[]; last: () => ServerMessage | undefined };

function conn(userId: string | null = null, countryCode?: string): TestConn {
  const inbox: ServerMessage[] = [];
  return {
    id: Math.random().toString(36),
    userId,
    countryCode,
    send: (m) => inbox.push(m),
    inbox,
    last: () => inbox.at(-1),
  };
}

/** In-memory stand-in for the database: slug -> owner and status. */
function fakeAccess(
  links: Record<string, { owner: string; status?: 'active' | 'revoked' | 'expired' }>,
) {
  const delivered = vi.fn<
    (slug: string, bytes: number, country: string | undefined) => Promise<void>
  >(async () => {});
  const access: LinkAccess = {
    authenticate: async (token) => (token === 'good-token-xyz' ? 'u1' : null),
    checkHost: async (userId, slugs) =>
      slugs.map((slug) => {
        const l = links[slug];
        if (!l) return { slug, reason: 'not-found' as const };
        if (l.owner !== userId) return { slug, reason: 'not-owner' as const };
        if (l.status && l.status !== 'active') return { slug, reason: l.status };
        return { slug, reason: null };
      }),
    checkJoin: async (slug) => {
      const l = links[slug];
      if (!l) return 'not-found';
      return l.status && l.status !== 'active' ? l.status : 'ok';
    },
    delivered,
  };
  return { access, delivered };
}

function setup(max = 20) {
  const { access, delivered } = fakeAccess({ [SLUG]: { owner: 'u1' }, [OTHER]: { owner: 'u2' } });
  return { hub: new SignalingHub({ maxViewersPerLink: max, access }), delivered };
}

async function hostAndJoin(hub: SignalingHub) {
  const host = conn('u1');
  const viewer = conn(null, 'DE');
  await hub.handle(host, { type: 'host', slugs: [SLUG] });
  await hub.handle(viewer, { type: 'join', slug: SLUG });
  const viewerId = (viewer.last() as { viewerId: string }).viewerId;
  return { host, viewer, viewerId };
}

describe('authentication', () => {
  it('refuses to host without a signed-in user', async () => {
    const { hub } = setup();
    const anon = conn();
    await hub.handle(anon, { type: 'host', slugs: [SLUG] });
    expect(anon.last()).toMatchObject({ type: 'error', code: 'unauthenticated' });
    expect(hub.isOnline(SLUG)).toBe(false);
  });

  it('accepts a bearer token in an auth message (extension)', async () => {
    const { hub } = setup();
    const ext = conn();
    await hub.handle(ext, { type: 'auth', token: 'bad-token-xyz' });
    expect(ext.last()).toMatchObject({ type: 'error', code: 'unauthenticated' });
    await hub.handle(ext, { type: 'auth', token: 'good-token-xyz' });
    expect(ext.last()).toEqual({ type: 'authed', userId: 'u1' });
    await hub.handle(ext, { type: 'host', slugs: [SLUG] });
    expect(hub.isOnline(SLUG)).toBe(true);
  });
});

describe('hosting', () => {
  it('hosts owned links and reports the rest', async () => {
    const { access } = fakeAccess({
      [SLUG]: { owner: 'u1' },
      [OTHER]: { owner: 'u2' },
      Revoked123456789: { owner: 'u1', status: 'revoked' },
    });
    const hub = new SignalingHub({ maxViewersPerLink: 20, access });
    const host = conn('u1');
    await hub.handle(host, {
      type: 'host',
      slugs: [SLUG, OTHER, 'Revoked123456789', 'Missing123456789'],
    });
    expect(host.last()).toEqual({
      type: 'hosted',
      slugs: [SLUG],
      rejected: [
        { slug: OTHER, reason: 'not-owner' },
        { slug: 'Revoked123456789', reason: 'revoked' },
        { slug: 'Missing123456789', reason: 'not-found' },
      ],
    });
    expect(hub.isOnline(OTHER)).toBe(false);
  });

  it('lets the newest sender for the same owner take over', async () => {
    const { hub } = setup();
    const { host, viewer } = await hostAndJoin(hub);
    const second = conn('u1');
    await hub.handle(second, { type: 'host', slugs: [SLUG] });
    expect(host.last()).toEqual({ type: 'taken-over', slug: SLUG });
    expect(viewer.last()).toEqual({ type: 'host-left' });
    hub.disconnect(host);
    expect(hub.isOnline(SLUG)).toBe(true);
  });

  it('unhosts only links it hosts', async () => {
    const { hub } = setup();
    const host = conn('u1');
    const other = conn('u2');
    await hub.handle(host, { type: 'host', slugs: [SLUG] });
    await hub.handle(other, { type: 'unhost', slugs: [SLUG] });
    expect(hub.isOnline(SLUG)).toBe(true);
    await hub.handle(host, { type: 'unhost', slugs: [SLUG] });
    expect(hub.isOnline(SLUG)).toBe(false);
  });
});

describe('joining', () => {
  it('answers with the link state: offline, revoked, expired, not found', async () => {
    const { access } = fakeAccess({
      [SLUG]: { owner: 'u1' },
      Revoked123456789: { owner: 'u1', status: 'revoked' },
      Expired123456789: { owner: 'u1', status: 'expired' },
    });
    const hub = new SignalingHub({ maxViewersPerLink: 20, access });
    const cases: [string, string][] = [
      [SLUG, 'offline'],
      ['Revoked123456789', 'revoked'],
      ['Expired123456789', 'expired'],
      ['Missing123456789', 'not-found'],
    ];
    for (const [slug, reason] of cases) {
      const v = conn();
      await hub.handle(v, { type: 'join', slug });
      expect(v.last()).toEqual({ type: 'refused', reason });
    }
  });

  it('enforces the viewer limit', async () => {
    const { hub } = setup(1);
    await hostAndJoin(hub);
    const late = conn();
    await hub.handle(late, { type: 'join', slug: SLUG });
    expect(late.last()).toEqual({ type: 'refused', reason: 'full' });
  });

  it('relays signals both ways and announces joins and leaves', async () => {
    const { hub } = setup();
    const { host, viewer, viewerId } = await hostAndJoin(hub);
    expect(host.last()).toEqual({ type: 'viewer-joined', slug: SLUG, viewerId });

    const offer = { sdp: { type: 'offer' as const, sdp: 'o' } };
    await hub.handle(host, { type: 'signal', to: viewerId, data: offer });
    expect(viewer.last()).toEqual({ type: 'signal', from: 'host', data: offer });

    const answer = { sdp: { type: 'answer' as const, sdp: 'a' } };
    await hub.handle(viewer, { type: 'signal', data: answer });
    expect(host.last()).toEqual({ type: 'signal', from: viewerId, slug: SLUG, data: answer });

    hub.disconnect(viewer);
    expect(host.last()).toEqual({ type: 'viewer-left', slug: SLUG, viewerId });
  });

  it('does not let another sender signal someone else’s viewer', async () => {
    const { hub } = setup();
    const { viewer, viewerId } = await hostAndJoin(hub);
    const stranger = conn('u2');
    await hub.handle(stranger, { type: 'host', slugs: [OTHER] });
    const before = viewer.inbox.length;
    await hub.handle(stranger, {
      type: 'signal',
      to: viewerId,
      data: { sdp: { type: 'offer', sdp: 'evil' } },
    });
    expect(viewer.inbox).toHaveLength(before);
  });
});

describe('closing links', () => {
  it('revoking kicks viewers and stops hosting', async () => {
    const { hub } = setup();
    const { host, viewer } = await hostAndJoin(hub);
    hub.closeLink(SLUG, 'revoked');
    expect(viewer.last()).toEqual({ type: 'revoked' });
    expect(host.last()).toEqual({ type: 'unhosted', slugs: [SLUG] });
    expect(hub.isOnline(SLUG)).toBe(false);
  });

  it('expiry tells viewers it expired', async () => {
    const { hub } = setup();
    const { viewer } = await hostAndJoin(hub);
    hub.closeLink(SLUG, 'expired');
    expect(viewer.last()).toEqual({ type: 'refused', reason: 'expired' });
  });
});

describe('view counting', () => {
  it('counts deliveries reported by the host, with the viewer’s country', async () => {
    const { hub, delivered } = setup();
    const { host, viewerId } = await hostAndJoin(hub);
    await hub.handle(conn('u2'), { type: 'delivered', slug: SLUG, viewerId, bytes: 5 });
    await hub.handle(host, { type: 'delivered', slug: SLUG, viewerId, bytes: 5 });
    expect(delivered).toHaveBeenCalledTimes(1);
    expect(delivered).toHaveBeenCalledWith(SLUG, 5, 'DE');
  });
});

describe('RateLimiter', () => {
  it('allows up to the limit per window, then resets', () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, () => t);
    expect(rl.take('a')).toBe(true);
    expect(rl.take('a')).toBe(true);
    expect(rl.take('a')).toBe(false);
    expect(rl.take('b')).toBe(true);
    t = 1000;
    expect(rl.take('a')).toBe(true);
  });

  it('sweeps old windows', () => {
    let t = 0;
    const rl = new RateLimiter(5, 1000, () => t);
    rl.take('a');
    rl.take('b');
    t = 5000;
    rl.take('c');
    expect(rl.size).toBe(1);
  });
});
