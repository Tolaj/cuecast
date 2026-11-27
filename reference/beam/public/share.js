// Sender side of sharing: keeps a room open on the signaling server and sends the
// recording file straight to each viewer over a WebRTC DataChannel.
import { CHUNK, createPeer, getRtcConfig, wsUrl } from './common.js';

const READ_SIZE = 1024 * 1024; // read the blob 1 MB at a time, send it in 64 KB messages
const HIGH_WATER = 8 * 1024 * 1024;
const LOW_WATER = 1024 * 1024;

export async function startSharing(recording, onUpdate) {
  const config = await getRtcConfig();
  const peers = new Map(); // viewerId -> { pc, dc }
  let stopped = false;
  let link = null;
  let delivered = 0;

  const status = () =>
    onUpdate({ link, connected: [...peers.values()].filter((p) => p.sending).length, delivered });

  const ws = new WebSocket(wsUrl());
  const signal = (to, data) => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'signal', to, data }));

  ws.onopen = () => ws.send(JSON.stringify({ type: 'host', secret: recording.shareSecret }));
  ws.onclose = () => {
    if (!stopped) onUpdate({ error: 'Lost connection to the server. Sharing stopped.' });
    stop();
  };
  ws.onmessage = async (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'hosted') {
      link = `${location.origin}/v/${msg.room}`;
      status();
    } else if (msg.type === 'viewer-joined') {
      connectViewer(msg.viewerId);
    } else if (msg.type === 'viewer-left') {
      closePeer(msg.viewerId);
    } else if (msg.type === 'signal') {
      await peers.get(msg.from)?.handle(msg.data).catch((e) => console.warn('signal error', e));
    } else if (msg.type === 'error') {
      onUpdate({
        error:
          msg.error === 'taken-over'
            ? 'This video is now being shared from another tab.'
            : `Sharing failed: ${msg.error}`,
      });
      stop();
    }
  };

  async function connectViewer(viewerId) {
    const { pc, handle } = createPeer(config, (data) => signal(viewerId, data));
    const dc = pc.createDataChannel('file', { ordered: true });
    dc.binaryType = 'arraybuffer';
    const peer = { pc, dc, handle, sending: false };
    peers.set(viewerId, peer);

    dc.onopen = async () => {
      peer.sending = true;
      status();
      try {
        await sendFile(dc, recording);
        delivered++;
      } catch (e) {
        console.warn('transfer stopped', e);
      }
      peer.sending = false;
      status();
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) closePeer(viewerId);
    };

    await pc.setLocalDescription(await pc.createOffer());
    signal(viewerId, { sdp: pc.localDescription.toJSON() });
  }

  function closePeer(id) {
    const p = peers.get(id);
    if (!p) return;
    p.pc.close();
    peers.delete(id);
    status();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    peers.forEach((p) => p.pc.close());
    peers.clear();
    if (ws.readyState <= 1) ws.close();
  }

  return { stop, get link() { return link; } };
}

function waitForDrain(dc) {
  return new Promise((resolve, reject) => {
    const done = () => {
      dc.removeEventListener('bufferedamountlow', done);
      dc.removeEventListener('close', fail);
      resolve();
    };
    const fail = () => {
      dc.removeEventListener('bufferedamountlow', done);
      reject(new Error('channel closed'));
    };
    dc.addEventListener('bufferedamountlow', done);
    dc.addEventListener('close', fail, { once: true });
  });
}

async function sendFile(dc, rec) {
  const { blob } = rec;
  dc.bufferedAmountLowThreshold = LOW_WATER;
  dc.send(
    JSON.stringify({
      type: 'meta',
      name: rec.name,
      size: blob.size,
      mime: rec.mime,
      durationMs: rec.durationMs,
      createdAt: rec.createdAt,
    }),
  );

  for (let offset = 0; offset < blob.size; offset += READ_SIZE) {
    const buf = await blob.slice(offset, offset + READ_SIZE).arrayBuffer();
    for (let i = 0; i < buf.byteLength; i += CHUNK) {
      if (dc.readyState !== 'open') throw new Error('channel closed');
      if (dc.bufferedAmount > HIGH_WATER) await waitForDrain(dc);
      dc.send(buf.slice(i, i + CHUNK));
    }
  }
  dc.send(JSON.stringify({ type: 'done' }));
}
