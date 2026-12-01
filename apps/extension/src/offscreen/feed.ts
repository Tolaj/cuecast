import { gathered } from '../shared/camera-feed';

/**
 * Sends the camera, live, to whatever shows it: the preview on a page and the floating controls.
 * The preview's camera before recording, the recorded one during it.
 */

/** A page's bubble and a controls window at most, with room for reconnecting. */
const MOST_VIEWERS = 4;
/** Plenty for a small circle. */
const MAX_BITRATE = 2_500_000;

const viewers = new Map<string, { pc: RTCPeerConnection; sender: RTCRtpSender }>();
let source: MediaStreamTrack | null = null;

export function setFeedTrack(track: MediaStreamTrack | null): void {
  if (source === track) return;
  source = track;
  for (const { sender } of viewers.values()) void sender.replaceTrack(track).catch(() => {});
}

export function closeFeed(id: string): void {
  viewers.get(id)?.pc.close();
  viewers.delete(id);
}

/** H.264 first: this computer's chip can encode and decode it. */
function preferHardware(transceiver: RTCRtpTransceiver): void {
  const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? [];
  const first = codecs.filter((c) => c.mimeType === 'video/H264');
  if (first.length)
    transceiver.setCodecPreferences([...first, ...codecs.filter((c) => !first.includes(c))]);
}

/** Answers a viewer's offer with the camera. */
export async function answerFeed(id: string, offer: string): Promise<string> {
  closeFeed(id);
  for (const old of [...viewers.keys()].slice(0, viewers.size - MOST_VIEWERS + 1)) closeFeed(old);
  const pc = new RTCPeerConnection();
  try {
    await pc.setRemoteDescription({ type: 'offer', sdp: offer });
    const transceiver = pc.getTransceivers()[0];
    if (!transceiver) throw new Error('Nothing to send to');
    transceiver.direction = 'sendonly';
    preferHardware(transceiver);
    const { sender } = transceiver;
    viewers.set(id, { pc, sender });
    await sender.replaceTrack(source);
    pc.onconnectionstatechange = () => {
      // A page that went away without saying so.
      if (pc.connectionState === 'failed' && viewers.get(id)?.pc === pc) closeFeed(id);
    };
    await pc.setLocalDescription(await pc.createAnswer());
    const parameters = sender.getParameters();
    if (parameters.encodings[0]) {
      parameters.encodings[0].maxBitrate = MAX_BITRATE;
      await sender.setParameters(parameters).catch(() => {});
    }
    await gathered(pc);
    return pc.localDescription!.sdp;
  } catch (e) {
    pc.close();
    viewers.delete(id);
    throw e;
  }
}
