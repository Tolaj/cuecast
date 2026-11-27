import { saveRecording, listRecordings, deleteRecording, updateRecording, getRecording } from './db.js';
import { startSharing } from './share.js';
import { fixDuration, formatBytes, formatDuration, extFor, safeFilename, randomId, toast } from './common.js';

const $ = (s) => document.querySelector(s);
const els = {
  idle: $('#recIdle'), live: $('#recLive'), unsupported: $('#unsupported'),
  start: $('#btnStart'), pause: $('#btnPause'), stop: $('#btnStop'),
  timer: $('#timer'), badge: $('#liveBadge'),
  optSystem: $('#optSystem'), optMic: $('#optMic'),
  list: $('#list'), empty: $('#empty'), storage: $('#storage'), tpl: $('#cardTpl'),
  player: $('#player'), playerVideo: $('#playerVideo'), playerTitle: $('#playerTitle'), playerClose: $('#playerClose'),
};

const shares = new Map(); // recordingId -> { handle, update }
const objectUrls = new Set();
let session = null;

// ---------- Recording ----------

function pickMime() {
  const candidates = [
    'video/mp4;codecs=avc1,opus',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

async function startRecording() {
  let display;
  try {
    display = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 }, cursor: 'always' },
      audio: els.optSystem.checked,
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      systemAudio: els.optSystem.checked ? 'include' : 'exclude',
    });
  } catch (e) {
    if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast(`Couldn't start: ${e.message}`);
    return;
  }

  let mic = null;
  if (els.optMic.checked) {
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      toast('Microphone blocked. Recording without it.');
    }
  }

  // Mix tab/system audio and mic into one track when both exist.
  const tracks = [...display.getVideoTracks()];
  const audioSources = [display, mic].filter((s) => s && s.getAudioTracks().length);
  let audioCtx = null;
  if (audioSources.length === 1) {
    tracks.push(...audioSources[0].getAudioTracks());
  } else if (audioSources.length > 1) {
    audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    audioSources.forEach((s) => audioCtx.createMediaStreamSource(s).connect(dest));
    tracks.push(...dest.stream.getAudioTracks());
  }

  const mimeType = pickMime();
  const recorder = new MediaRecorder(
    new MediaStream(tracks),
    mimeType ? { mimeType, videoBitsPerSecond: 5_000_000 } : {},
  );

  session = {
    recorder, display, mic, audioCtx, mimeType,
    chunks: [], elapsed: 0, resumedAt: performance.now(), timer: null,
  };

  recorder.ondataavailable = (e) => e.data.size && session?.chunks.push(e.data);
  recorder.onstop = finishRecording;
  // The browser's own "Stop sharing" bar ends the video track.
  display.getVideoTracks()[0].addEventListener('ended', () => recorder.state !== 'inactive' && recorder.stop());

  recorder.start(1000);
  session.timer = setInterval(renderTimer, 250);
  renderTimer();
  setLiveUI(true);
}

function elapsedMs() {
  if (!session) return 0;
  const running = session.recorder.state === 'recording' ? performance.now() - session.resumedAt : 0;
  return session.elapsed + running;
}

function renderTimer() {
  els.timer.textContent = formatDuration(elapsedMs());
}

function togglePause() {
  const r = session?.recorder;
  if (!r) return;
  if (r.state === 'recording') {
    session.elapsed += performance.now() - session.resumedAt;
    r.pause();
    els.pause.textContent = 'Resume';
    els.badge.classList.add('paused');
  } else if (r.state === 'paused') {
    session.resumedAt = performance.now();
    r.resume();
    els.pause.textContent = 'Pause';
    els.badge.classList.remove('paused');
  }
}

async function finishRecording() {
  const s = session;
  if (!s) return;
  const durationMs = elapsedMs();
  session = null;
  clearInterval(s.timer);
  s.display.getTracks().forEach((t) => t.stop());
  s.mic?.getTracks().forEach((t) => t.stop());
  s.audioCtx?.close();
  setLiveUI(false);

  const mime = s.recorder.mimeType || s.mimeType || 'video/webm';
  const blob = new Blob(s.chunks, { type: mime.split(';')[0] });
  if (!blob.size) return toast('Nothing was recorded.');

  const createdAt = Date.now();
  const rec = {
    id: crypto.randomUUID(),
    name: `Recording ${new Date(createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`,
    createdAt,
    durationMs,
    mime: blob.type,
    size: blob.size,
    blob,
    thumb: await makeThumbnail(blob).catch(() => null),
    shareSecret: randomId(24),
  };
  try {
    await saveRecording(rec);
    toast('Saved in this browser.');
  } catch (e) {
    toast(`Couldn't save: ${e.message}. Downloading instead.`);
    download(rec);
  }
  updateBeforeUnload();
  render();
}

function setLiveUI(live) {
  els.idle.hidden = live;
  els.live.hidden = !live;
  els.pause.textContent = 'Pause';
  els.badge.classList.remove('paused');
  document.title = live ? '● Recording · Beam' : 'Beam · Record and share your screen';
}

function makeThumbnail(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const cleanup = () => URL.revokeObjectURL(url);
    const timeout = setTimeout(() => (cleanup(), reject(new Error('thumb timeout'))), 8000);
    v.onloadeddata = () => (v.currentTime = 0.3);
    v.onseeked = () => {
      const w = 480;
      const h = Math.round((v.videoHeight / v.videoWidth) * w) || 270;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(v, 0, 0, w, h);
      c.toBlob((b) => (clearTimeout(timeout), cleanup(), b ? resolve(b) : reject(new Error('no thumb'))), 'image/jpeg', 0.75);
    };
    v.onerror = () => (clearTimeout(timeout), cleanup(), reject(v.error));
    v.src = url;
  });
}

// ---------- Library ----------

function trackUrl(blob) {
  const u = URL.createObjectURL(blob);
  objectUrls.add(u);
  return u;
}

async function render() {
  objectUrls.forEach((u) => URL.revokeObjectURL(u));
  objectUrls.clear();
  const recs = await listRecordings();
  els.list.replaceChildren(...recs.map(cardFor));
  els.empty.hidden = recs.length > 0;
  renderStorage();
}

function cardFor(rec) {
  const node = els.tpl.content.firstElementChild.cloneNode(true);
  node.dataset.id = rec.id;
  const img = node.querySelector('img');
  if (rec.thumb) img.src = trackUrl(rec.thumb);
  else img.remove();
  node.querySelector('.dur').textContent = formatDuration(rec.durationMs);
  const name = node.querySelector('.name');
  name.value = rec.name;
  name.addEventListener('change', async () => {
    const v = name.value.trim() || 'Untitled';
    name.value = v;
    await updateRecording(rec.id, { name: v });
  });
  name.addEventListener('keydown', (e) => e.key === 'Enter' && name.blur());
  node.querySelector('.meta').textContent =
    `${formatBytes(rec.size)} · ${extFor(rec.mime).toUpperCase()} · ${new Date(rec.createdAt).toLocaleDateString()}`;

  const share = shares.get(rec.id);
  if (share) attachSharePanel(node, rec.id);
  return node;
}

els.list.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const card = btn.closest('.rec-card');
  const id = card.dataset.id;
  const act = btn.dataset.act;

  if (act === 'play') {
    const rec = await getRecording(id);
    openPlayer(rec);
  } else if (act === 'download') {
    download(await getRecording(id));
  } else if (act === 'delete') {
    if (!confirm('Delete this recording from this browser? Anyone with its link will no longer be able to get it.')) return;
    stopShare(id);
    await deleteRecording(id);
    render();
  } else if (act === 'share') {
    if (shares.has(id)) stopShare(id, card);
    else beginShare(id, card);
  } else if (act === 'copy') {
    const input = card.querySelector('.share-link input');
    await navigator.clipboard.writeText(input.value).catch(() => input.select());
    toast('Link copied');
  }
});

async function beginShare(id, card) {
  const rec = await getRecording(id);
  if (!rec.shareSecret) {
    rec.shareSecret = randomId(24);
    await saveRecording(rec);
  }
  const entry = { handle: null, last: { link: null, connected: 0, delivered: 0 } };
  shares.set(id, entry);
  attachSharePanel(card, id);
  entry.handle = await startSharing(rec, (u) => {
    if (u.error) {
      toast(u.error);
      stopShare(id);
      return;
    }
    entry.last = u;
    const c = els.list.querySelector(`[data-id="${id}"]`);
    if (c) updateSharePanel(c, u);
  });
  updateBeforeUnload();
}

function attachSharePanel(card, id) {
  card.querySelector('.share-panel').hidden = false;
  const btn = card.querySelector('[data-act="share"]');
  btn.textContent = 'Stop sharing';
  btn.classList.remove('primary');
  updateSharePanel(card, shares.get(id).last);
}

function updateSharePanel(card, { link, connected, delivered }) {
  card.querySelector('.share-link input').value = link || 'Creating link…';
  const parts = ['Live while this tab stays open'];
  if (connected) parts.push(`sending to ${connected} viewer${connected > 1 ? 's' : ''}`);
  if (delivered) parts.push(`delivered ${delivered}×`);
  card.querySelector('.share-status').textContent = parts.join(' · ');
}

function stopShare(id, card = els.list.querySelector(`[data-id="${id}"]`)) {
  const entry = shares.get(id);
  if (!entry) return;
  entry.handle?.stop();
  shares.delete(id);
  if (card) {
    card.querySelector('.share-panel').hidden = true;
    const btn = card.querySelector('[data-act="share"]');
    btn.textContent = 'Share link';
    btn.classList.add('primary');
  }
  updateBeforeUnload();
}

function updateBeforeUnload() {
  window.onbeforeunload = shares.size || session ? (e) => (e.preventDefault(), (e.returnValue = '')) : null;
}

function download(rec) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(rec.blob);
  a.href = url;
  a.download = `${safeFilename(rec.name)}.${extFor(rec.mime)}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function openPlayer(rec) {
  const v = els.playerVideo;
  if (v.src) URL.revokeObjectURL(v.src);
  els.playerTitle.textContent = rec.name;
  fixDuration(v);
  v.src = URL.createObjectURL(rec.blob);
  els.player.showModal();
  v.play().catch(() => {});
}

function closePlayer() {
  const v = els.playerVideo;
  v.pause();
  if (v.src) URL.revokeObjectURL(v.src);
  v.removeAttribute('src');
  v.load();
  els.player.close();
}

async function renderStorage() {
  if (!navigator.storage?.estimate) return;
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  els.storage.textContent = quota ? `${formatBytes(usage)} used of ${formatBytes(quota)} available` : '';
}

// ---------- Init ----------

if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
  els.unsupported.hidden = false;
  els.start.disabled = true;
}

// Ask the browser not to evict our recordings when disk space gets low.
navigator.storage?.persist?.().catch(() => {});

els.start.addEventListener('click', async () => {
  els.start.disabled = true;
  await startRecording();
  els.start.disabled = false;
  updateBeforeUnload();
});
els.pause.addEventListener('click', togglePause);
els.stop.addEventListener('click', () => session?.recorder.state !== 'inactive' && session.recorder.stop());
els.playerClose.addEventListener('click', closePlayer);
els.player.addEventListener('close', () => els.playerVideo.pause());
els.player.addEventListener('click', (e) => e.target === els.player && closePlayer());

render();

// Exposed for automated tests only.
window.__beam = { saveRecording, render, beginShare, shares };
