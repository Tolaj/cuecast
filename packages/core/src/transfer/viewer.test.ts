import type { JoinResponse, ViewerWaitResponse } from '@cuecast/protocol';
import { describe, expect, it } from 'vitest';
import type { ViewerSignaling } from './signaling';
import { ViewerClient, type ViewerState } from './viewer';

const SLUG = 'AbCdEfGh12345678';
const OK: JoinResponse = {
  ok: true,
  sessionId: 's'.repeat(22),
  key: 'k'.repeat(22),
  senderOnline: false,
};

function fakeSignaling(opts: {
  join?: JoinResponse;
  waits?: ViewerWaitResponse[];
}): ViewerSignaling & { joins: number; leaves: number } {
  const waits = [...(opts.waits ?? [])];
  const s = {
    joins: 0,
    leaves: 0,
    async join() {
      s.joins++;
      return opts.join ?? OK;
    },
    async waitOffer() {
      await new Promise((r) => setTimeout(r, 1));
      return waits.shift() ?? { state: 'waiting' as const };
    },
    async answer() {},
    leave() {
      s.leaves++;
    },
  };
  return s;
}

const tick = () => new Promise((r) => setTimeout(r, 20));

describe('ViewerClient', () => {
  it('does not join if stopped while fetching the RTC config', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const signaling = fakeSignaling({});
    const client = new ViewerClient({
      signaling,
      slug: SLUG,
      getRtcConfig: async () => {
        await gate;
        return {};
      },
      onState: () => {},
    });
    // React StrictMode mounts, unmounts and remounts effects in quick succession.
    client.start();
    client.stop();
    release();
    await tick();
    expect(signaling.joins).toBe(0);
  });

  it('only the latest of overlapping connects joins', async () => {
    const signaling = fakeSignaling({});
    const client = new ViewerClient({
      signaling,
      slug: SLUG,
      getRtcConfig: async () => ({}),
      onState: () => {},
    });
    client.start();
    client.start();
    await tick();
    expect(signaling.joins).toBe(1);
    client.stop();
    expect(signaling.leaves).toBe(1);
  });

  it('shows offline while the sender is away, then stops on revoke', async () => {
    const states: ViewerState[] = [];
    const signaling = fakeSignaling({
      waits: [{ state: 'waiting' }, { state: 'closed', reason: 'revoked' }],
    });
    const client = new ViewerClient({
      signaling,
      slug: SLUG,
      getRtcConfig: async () => ({}),
      onState: (s) => states.push(s),
    });
    client.start();
    await tick();
    expect(states.map((s) => s.kind)).toEqual(['connecting', 'offline', 'refused']);
    expect(states.at(-1)).toEqual({ kind: 'refused', reason: 'revoked', retryInMs: null });
  });

  it('gives up on a sender that never comes back', async () => {
    const states: ViewerState[] = [];
    const client = new ViewerClient({
      signaling: fakeSignaling({}),
      slug: SLUG,
      getRtcConfig: async () => ({}),
      onState: (s) => states.push(s),
      giveUpAfterMs: 5,
    });
    client.start();
    await tick();
    expect(states.at(-1)).toEqual({ kind: 'offline', retryInMs: null });
  });

  it('retries a full link later', async () => {
    const states: ViewerState[] = [];
    const client = new ViewerClient({
      signaling: fakeSignaling({ join: { ok: false, reason: 'full' } }),
      slug: SLUG,
      getRtcConfig: async () => ({}),
      onState: (s) => states.push(s),
    });
    client.start();
    await tick();
    expect(states.at(-1)).toMatchObject({ kind: 'refused', reason: 'full' });
    expect((states.at(-1) as { retryInMs: number }).retryInMs).toBeGreaterThan(0);
    client.stop();
  });
});
