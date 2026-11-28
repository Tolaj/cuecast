import type { Sdp } from '@cuecast/protocol';

/**
 * Waits until the connection has found its network candidates (or `timeoutMs` passes), so the
 * description we send already contains them. One offer and one answer then replace the stream of
 * candidate messages trickle ICE would need, which keeps HTTP signaling to a few requests.
 */
export function iceGatheringComplete(pc: RTCPeerConnection, timeoutMs = 2500): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    // Slow TURN servers shouldn't hold the viewer up; whatever was found so far is usually enough.
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

/** Sets the local description and returns it once candidates are gathered. */
export async function localDescription(
  pc: RTCPeerConnection,
  type: 'offer' | 'answer',
  timeoutMs?: number,
): Promise<Sdp> {
  await pc.setLocalDescription(type === 'offer' ? await pc.createOffer() : await pc.createAnswer());
  await iceGatheringComplete(pc, timeoutMs);
  const desc = pc.localDescription;
  if (!desc?.sdp) throw new Error('No local description');
  return { type, sdp: desc.sdp };
}
