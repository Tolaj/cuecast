// Viewer side: joins the room for this link and receives the file over a DataChannel.
import { createPeer, getRtcConfig, wsUrl, fixDuration, formatBytes, formatDuration, extFor, safeFilename } from './common.js';

const $ = (s) => document.querySelector(s);
const room = location.pathname.split('/').pop();

let ws;
let peer;
let meta = null;
let chunks = [];
let received = 0;
let finished = false;
let retryTimer = null;

function setStatus(title, text) {
  $('#title').textContent = title;
  $('#status').textContent = text;
}

function showProgress() {
  $('#progressWrap').hidden = false;
  const pct = meta.size ? Math.min(100, (received / meta.size) * 100) : 0;
  $('#bar').style.width = `${pct}%`;
  $('#progressText').textContent = `${formatBytes(received)} of ${formatBytes(meta.size)} (${pct.toFixed(0)}%)`;
}

function resetTransfer() {
  meta = null;
  chunks = [];
  received = 0;
  $('#progressWrap').hidden = true;
  $('#progressText').textContent = '';
}

async function connect() {
  clearTimeout(retryTimer);
  if (ws) {
    ws.onmessage = null;
    ws.close();
  }
  const config = await getRtcConfig();
  ws = new WebSocket(wsUrl());

  ws.onopen = () => ws.send(JSON.stringify({ type: 'join', room }));
  ws.onmessage = async (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'no-host') {
      setStatus(
        'Sender is offline',
        "This recording lives on the sender's device. It can only be sent while their Beam tab is open. We'll keep trying.",
      );
      ws.close();
      retryTimer = setTimeout(connect, 5000);
    } else if (msg.type === 'joined') {
      setStatus('Connecting…', 'Found the sender. Opening a direct connection.');
      peer = createPeer(config, (data) => ws.send(JSON.stringify({ type: 'signal', data })));
      peer.pc.ondatachannel = (e) => receive(e.channel);
      peer.pc.onconnectionstatechange = () => {
        if (peer?.pc.connectionState === 'failed' && !finished) {
          setStatus(
            "Couldn't connect",
            'A direct connection to the sender failed. This usually means a strict firewall on one side. Try again on a different network.',
          );
        }
      };
    } else if (msg.type === 'signal') {
      await peer?.handle(msg.data).catch((e) => console.warn(e));
    } else if (msg.type === 'host-left' && !finished) {
      peer?.pc.close();
      peer = null;
      resetTransfer();
      setStatus('Sender went offline', "The sender closed their tab before the video finished. We'll reconnect when they're back.");
      retryTimer = setTimeout(connect, 5000);
    } else if (msg.type === 'error') {
      setStatus('Unavailable', msg.error === 'full' ? 'Too many people are watching right now. Try again shortly.' : msg.error);
    }
  };
}

function receive(dc) {
  dc.binaryType = 'arraybuffer';
  dc.onmessage = (e) => {
    if (typeof e.data === 'string') {
      const msg = JSON.parse(e.data);
      if (msg.type === 'meta') {
        resetTransfer();
        meta = msg;
        document.title = `${meta.name} · Beam`;
        setStatus(meta.name, `Receiving ${formatDuration(meta.durationMs)} of video directly from the sender.`);
        showProgress();
      } else if (msg.type === 'done') {
        complete();
      }
      return;
    }
    chunks.push(e.data);
    received += e.data.byteLength;
    if (chunks.length % 16 === 0) showProgress();
  };
}

function complete() {
  finished = true;
  const blob = new Blob(chunks, { type: meta.mime || 'video/webm' });
  chunks = [];
  peer?.pc.close();
  ws?.close();

  const url = URL.createObjectURL(blob);
  const video = $('#video');
  fixDuration(video);
  video.src = url;

  $('#loading').hidden = true;
  $('#ready').hidden = false;
  $('#readyTitle').textContent = meta.name;
  $('#readyMeta').textContent = `${formatDuration(meta.durationMs)} · ${formatBytes(blob.size)} · recorded ${new Date(meta.createdAt).toLocaleString()}`;
  const dl = $('#download');
  dl.href = url;
  dl.download = `${safeFilename(meta.name)}.${extFor(meta.mime)}`;

  if (blob.size !== meta.size) console.warn(`Size mismatch: got ${blob.size}, expected ${meta.size}`);
  window.__beamDone = { size: blob.size, expected: meta.size };
}

if (!room || room === 'watch.html') setStatus('Invalid link', 'This link is missing its video id.');
else connect();
