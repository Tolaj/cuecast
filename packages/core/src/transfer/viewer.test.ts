import { describe, expect, it } from 'vitest';
import { ViewerClient, type ViewerState } from './viewer';

class FakeWS {
  static created = 0;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.created++;
  }
  send(): void {}
  close(): void {}
}

describe('ViewerClient', () => {
  it('does not connect if stopped while fetching the RTC config', async () => {
    FakeWS.created = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const states: ViewerState[] = [];
    const client = new ViewerClient({
      wsUrl: 'ws://x/ws',
      slug: 'AbCdEfGh12345678',
      getRtcConfig: async () => {
        await gate;
        return {};
      },
      onState: (s) => states.push(s),
      WebSocketImpl: FakeWS as unknown as typeof WebSocket,
    });

    // React StrictMode mounts, unmounts and remounts effects in quick succession.
    client.start();
    client.stop();
    release();
    await new Promise((r) => setTimeout(r, 0));

    expect(FakeWS.created).toBe(0);
  });

  it('only the latest of overlapping connects opens a socket', async () => {
    FakeWS.created = 0;
    const client = new ViewerClient({
      wsUrl: 'ws://x/ws',
      slug: 'AbCdEfGh12345678',
      getRtcConfig: async () => ({}),
      onState: () => {},
      WebSocketImpl: FakeWS as unknown as typeof WebSocket,
    });
    client.start();
    client.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeWS.created).toBe(1);
    client.stop();
  });
});
