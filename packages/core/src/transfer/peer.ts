import type { SignalData } from '@cuecast/protocol';

export interface Peer {
  pc: RTCPeerConnection;
  /** Feed a signal from the remote side. Answers offers automatically. */
  handle(data: SignalData): Promise<void>;
}

/**
 * Wraps RTCPeerConnection so ICE candidates that arrive before the remote description
 * is set are queued instead of throwing.
 */
export function createPeer(
  config: RTCConfiguration,
  sendSignal: (data: SignalData) => void,
  PeerConnection: typeof RTCPeerConnection = RTCPeerConnection,
): Peer {
  const pc = new PeerConnection(config);
  const pending: RTCIceCandidateInit[] = [];

  pc.onicecandidate = (e) => {
    if (e.candidate) sendSignal({ candidate: e.candidate.toJSON() });
  };

  async function handle(data: SignalData): Promise<void> {
    if ('sdp' in data) {
      await pc.setRemoteDescription(data.sdp as RTCSessionDescriptionInit);
      while (pending.length) await pc.addIceCandidate(pending.shift()).catch(() => {});
      if (data.sdp.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        const local = pc.localDescription;
        if (local) sendSignal({ sdp: { type: local.type, sdp: local.sdp } });
      }
    } else if ('candidate' in data) {
      const cand = data.candidate as RTCIceCandidateInit;
      if (pc.remoteDescription) await pc.addIceCandidate(cand).catch(() => {});
      else pending.push(cand);
    }
  }

  return { pc, handle };
}
