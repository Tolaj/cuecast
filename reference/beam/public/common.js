// Helpers shared by the recorder page and the watch page.

export const CHUNK = 64 * 1024; // DataChannel message size that works across Chrome, Firefox and Safari

export async function getRtcConfig() {
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    return await res.json();
  } catch {
    return { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
  }
}

export const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

export function randomId(bytes = 24) {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...arr)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Wraps RTCPeerConnection so ICE candidates that arrive before the remote description are queued.
export function createPeer(config, sendSignal) {
  const pc = new RTCPeerConnection(config);
  const pending = [];
  pc.onicecandidate = (e) => e.candidate && sendSignal({ candidate: e.candidate.toJSON() });

  async function handle(data) {
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      while (pending.length) await pc.addIceCandidate(pending.shift()).catch(() => {});
      if (data.sdp.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        sendSignal({ sdp: pc.localDescription.toJSON() });
      }
    } else if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else pending.push(data.candidate);
    }
  }

  return { pc, handle };
}

// MediaRecorder output often has no duration in its header, which breaks the seek bar.
// Seeking far past the end forces the browser to work out the real duration.
export function fixDuration(video) {
  video.addEventListener(
    'loadedmetadata',
    () => {
      if (video.duration !== Infinity && !Number.isNaN(video.duration)) return;
      const reset = () => {
        video.removeEventListener('timeupdate', reset);
        video.currentTime = 0;
      };
      video.addEventListener('timeupdate', reset);
      video.currentTime = 1e101;
    },
    { once: true },
  );
}

export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(n >= 10 ? 0 : 1)} ${units[i]}`;
}

export const extFor = (mime = '') => (mime.includes('mp4') ? 'mp4' : 'webm');

export function safeFilename(name) {
  return (name || 'recording').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 100) || 'recording';
}

export function toast(text, ms = 3500) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, ms);
}
