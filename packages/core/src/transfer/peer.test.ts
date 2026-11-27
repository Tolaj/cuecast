import type { SignalData } from '@cuecast/protocol';
import { describe, expect, it } from 'vitest';
import { createPeer } from './peer';

class FakePC {
  static last: FakePC;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: { type: RTCSdpType; sdp: string } | null = null;
  added: RTCIceCandidateInit[] = [];
  onicecandidate: ((e: { candidate: { toJSON(): RTCIceCandidateInit } | null }) => void) | null =
    null;

  constructor() {
    FakePC.last = this;
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
  }
  async addIceCandidate(c: RTCIceCandidateInit) {
    if (!this.remoteDescription) throw new Error('no remote description');
    this.added.push(c);
  }
  async createAnswer() {
    return { type: 'answer' as const, sdp: 'answer-sdp' };
  }
  async setLocalDescription(d: { type: RTCSdpType; sdp: string }) {
    this.localDescription = d;
  }
}

const PC = FakePC as unknown as typeof RTCPeerConnection;

describe('createPeer', () => {
  it('queues ICE candidates until the remote description is set', async () => {
    const sent: SignalData[] = [];
    const peer = createPeer({}, (d) => sent.push(d), PC);
    const cand = { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 };

    await peer.handle({ candidate: cand });
    await peer.handle({ candidate: { ...cand, candidate: 'candidate:2' } });
    expect(FakePC.last.added).toHaveLength(0);

    await peer.handle({ sdp: { type: 'offer', sdp: 'offer-sdp' } });
    expect(FakePC.last.added.map((c) => c.candidate)).toEqual(['candidate:1', 'candidate:2']);
    expect(sent).toEqual([{ sdp: { type: 'answer', sdp: 'answer-sdp' } }]);
  });

  it('adds candidates directly once connected', async () => {
    const peer = createPeer({}, () => {}, PC);
    await peer.handle({ sdp: { type: 'answer', sdp: 'x' } });
    await peer.handle({ candidate: { candidate: 'candidate:3' } });
    expect(FakePC.last.added).toHaveLength(1);
  });

  it('forwards local ICE candidates', () => {
    const sent: SignalData[] = [];
    createPeer({}, (d) => sent.push(d), PC);
    FakePC.last.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: 'c' }) } });
    FakePC.last.onicecandidate?.({ candidate: null });
    expect(sent).toEqual([{ candidate: { candidate: 'c' } }]);
  });
});
