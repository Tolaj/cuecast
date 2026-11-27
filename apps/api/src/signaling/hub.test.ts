import type { ServerMessage } from '@cuecast/protocol';
import { describe, expect, it, vi } from 'vitest';
import { SignalingHub, slugForSecret, type Conn } from './hub';
import { RateLimiter } from './rate-limit';

const SECRET = 'sender-secret-0123456789';
const SLUG = slugForSecret(SECRET);

function conn(): Conn & { inbox: ServerMessage[]; last: () => ServerMessage | undefined } {
  const inbox: ServerMessage[] = [];
  return {
    id: Math.random().toString(36),
    send: (m) => inbox.push(m),
    inbox,
    last: () => inbox.at(-1),
  };
}

const hub = (max = 20) => new SignalingHub({ maxViewersPerLink: max });

describe('SignalingHub', () => {
  it('derives a stable, URL-safe slug from the secret', () => {
    expect(SLUG).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(slugForSecret(SECRET)).toBe(SLUG);
    expect(slugForSecret(`${SECRET}x`)).not.toBe(SLUG);
  });

  it('hosts many links on one connection', () => {
    const h = hub();
    const host = conn();
    h.handle(host, { type: 'host', secrets: [SECRET, 'another-secret-0123456789'] });
    expect(host.last()).toEqual({
      type: 'hosted',
      slugs: [SLUG, slugForSecret('another-secret-0123456789')],
    });
    expect(h.isOnline(SLUG)).toBe(true);
  });

  it('refuses viewers when the sender is offline', () => {
    const h = hub();
    const viewer = conn();
    h.handle(viewer, { type: 'join', slug: SLUG });
    expect(viewer.last()).toEqual({ type: 'refused', reason: 'offline' });
  });

  it('relays signals both ways and announces joins and leaves', () => {
    const h = hub();
    const host = conn();
    const viewer = conn();
    h.handle(host, { type: 'host', secrets: [SECRET] });
    h.handle(viewer, { type: 'join', slug: SLUG });

    const joined = viewer.last();
    expect(joined?.type).toBe('joined');
    const viewerId = (joined as { viewerId: string }).viewerId;
    expect(host.last()).toEqual({ type: 'viewer-joined', slug: SLUG, viewerId });

    const offer = { sdp: { type: 'offer' as const, sdp: 'o' } };
    h.handle(host, { type: 'signal', to: viewerId, data: offer });
    expect(viewer.last()).toEqual({ type: 'signal', from: 'host', data: offer });

    const answer = { sdp: { type: 'answer' as const, sdp: 'a' } };
    h.handle(viewer, { type: 'signal', data: answer });
    expect(host.last()).toEqual({ type: 'signal', from: viewerId, slug: SLUG, data: answer });

    h.disconnect(viewer);
    expect(host.last()).toEqual({ type: 'viewer-left', slug: SLUG, viewerId });
  });

  it('tells viewers when the sender leaves', () => {
    const h = hub();
    const host = conn();
    const viewer = conn();
    h.handle(host, { type: 'host', secrets: [SECRET] });
    h.handle(viewer, { type: 'join', slug: SLUG });
    h.disconnect(host);
    expect(viewer.last()).toEqual({ type: 'host-left' });
    expect(h.isOnline(SLUG)).toBe(false);
  });

  it('lets the newest sender take over a link', () => {
    const h = hub();
    const oldHost = conn();
    const newHost = conn();
    const viewer = conn();
    h.handle(oldHost, { type: 'host', secrets: [SECRET] });
    h.handle(viewer, { type: 'join', slug: SLUG });
    h.handle(newHost, { type: 'host', secrets: [SECRET] });

    expect(oldHost.last()).toEqual({ type: 'taken-over', slug: SLUG });
    expect(viewer.last()).toEqual({ type: 'host-left' });
    // The old host disconnecting must not take the link down.
    h.disconnect(oldHost);
    expect(h.isOnline(SLUG)).toBe(true);
  });

  it('enforces the viewer limit', () => {
    const h = hub(1);
    h.handle(conn(), { type: 'host', secrets: [SECRET] });
    h.handle(conn(), { type: 'join', slug: SLUG });
    const second = conn();
    h.handle(second, { type: 'join', slug: SLUG });
    expect(second.last()).toEqual({ type: 'refused', reason: 'full' });
  });

  it('does not let a viewer signal another link or a stranger signal a viewer', () => {
    const h = hub();
    const host = conn();
    const stranger = conn();
    const viewer = conn();
    h.handle(host, { type: 'host', secrets: [SECRET] });
    h.handle(viewer, { type: 'join', slug: SLUG });
    const viewerId = (viewer.last() as { viewerId: string }).viewerId;
    const before = viewer.inbox.length;

    h.handle(stranger, { type: 'host', secrets: ['stranger-secret-012345678'] });
    h.handle(stranger, {
      type: 'signal',
      to: viewerId,
      data: { sdp: { type: 'offer', sdp: 'evil' } },
    });
    expect(viewer.inbox).toHaveLength(before);
  });

  it('only counts deliveries reported by the link host', () => {
    const onDelivered = vi.fn();
    const h = new SignalingHub({ maxViewersPerLink: 20, onDelivered });
    const host = conn();
    h.handle(host, { type: 'host', secrets: [SECRET] });
    h.handle(conn(), { type: 'delivered', slug: SLUG, viewerId: 'viewer-123', bytes: 5 });
    h.handle(host, { type: 'delivered', slug: SLUG, viewerId: 'viewer-123', bytes: 5 });
    expect(onDelivered).toHaveBeenCalledTimes(1);
  });

  it('unhosts only links it owns', () => {
    const h = hub();
    const host = conn();
    const other = conn();
    h.handle(host, { type: 'host', secrets: [SECRET] });
    h.handle(other, { type: 'unhost', slugs: [SLUG] });
    expect(h.isOnline(SLUG)).toBe(true);
    h.handle(host, { type: 'unhost', slugs: [SLUG] });
    expect(h.isOnline(SLUG)).toBe(false);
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
