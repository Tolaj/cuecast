/**
 * The extension's camera, live: a connection inside this computer from the recorder to whatever
 * shows it. A web page can't open the extension's camera, but it can be sent the picture, and a
 * live video keeps up where a stream of still pictures lags behind.
 */

export interface FeedSignals {
  /** Hands the recorder an offer; resolves with its answer, or null if it can't. */
  offer: (id: string, sdp: string) => Promise<string | null>;
  stop: (id: string) => void;
}

/** Long enough to list this computer's own addresses, which is all it needs. */
const GATHER_MS = 1_000;

/** Resolves once the connection has listed how it can be reached. */
export function gathered(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => {
      if (pc.iceGatheringState === 'complete') resolve();
    };
    pc.addEventListener('icegatheringstatechange', done);
    setTimeout(resolve, GATHER_MS);
  });
}

/**
 * Asks for the camera and calls `onStream` with it, or with null if the connection fails. Returns
 * what ends it.
 */
export function receiveCamera(
  signals: FeedSignals,
  onStream: (stream: MediaStream | null) => void,
): () => void {
  // Not randomUUID: this also runs on pages that aren't secure.
  const id = Math.random().toString(36).slice(2);
  const pc = new RTCPeerConnection();
  let closed = false;
  const fail = () => {
    if (!closed) onStream(null);
  };
  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.ontrack = (e) => {
    if (!closed) onStream(new MediaStream([e.track]));
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') fail();
  };
  void (async () => {
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (closed) return;
    const answer = await signals.offer(id, pc.localDescription!.sdp);
    if (closed) return;
    if (!answer) return fail();
    await pc.setRemoteDescription({ type: 'answer', sdp: answer });
  })().catch(fail);
  return () => {
    closed = true;
    pc.close();
    signals.stop(id);
  };
}
