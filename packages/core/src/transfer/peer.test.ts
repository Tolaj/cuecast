import { describe, expect, it } from 'vitest';
import { iceGatheringComplete, localDescription } from './peer';

class FakePC extends EventTarget {
  iceGatheringState: RTCIceGatheringState = 'new';
  localDescription: { type: RTCSdpType; sdp: string } | null = null;
  async createOffer() {
    return { type: 'offer' as const, sdp: 'offer-sdp' };
  }
  async createAnswer() {
    return { type: 'answer' as const, sdp: 'answer-sdp' };
  }
  async setLocalDescription(d: { type: RTCSdpType; sdp: string }) {
    this.iceGatheringState = 'gathering';
    this.localDescription = d;
    // Candidates come in, then gathering finishes and the description includes them.
    setTimeout(() => {
      this.localDescription = { type: d.type, sdp: `${d.sdp}+candidates` };
      this.iceGatheringState = 'complete';
      this.dispatchEvent(new Event('icegatheringstatechange'));
    }, 10);
  }
}
const pc = (p: FakePC) => p as unknown as RTCPeerConnection;

describe('ICE gathering', () => {
  it('sends the description only once candidates are in it', async () => {
    expect(await localDescription(pc(new FakePC()), 'offer')).toEqual({
      type: 'offer',
      sdp: 'offer-sdp+candidates',
    });
    expect((await localDescription(pc(new FakePC()), 'answer')).type).toBe('answer');
  });

  it('gives up waiting after the timeout', async () => {
    const stuck = new FakePC();
    stuck.iceGatheringState = 'gathering';
    const started = Date.now();
    await iceGatheringComplete(pc(stuck), 30);
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });
});
