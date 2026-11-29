import { E2E } from '../shared/config';
import { listen, offscreenRequestSchema, type ExtState } from '../shared/messages';
import { bridgeStatus, connectBridge, onBridgeChange, pair, unpair } from './bridge';
import {
  addMarker,
  getRecordingStatus,
  onRecordingChange,
  pauseRecording,
  resumeRecording,
  startRecording,
  stopRecording,
  discardRecording,
  store,
} from './recording';
import {
  deviceLinks,
  hostedCount,
  onSenderChange,
  setKeepSharing,
  shareRecording,
  sync,
  wake,
} from './sender';

/** The offscreen document: the extension's always-on recorder, share host and agent bridge. */

function state(): ExtState {
  const r = getRecordingStatus();
  return {
    recording: r.state,
    elapsedMs: r.elapsedMs,
    markers: r.markers,
    agent: r.agent,
    bridge: bridgeStatus(),
    hostedLinks: hostedCount(),
  };
}

/** Pushes state to the popup, library page and badge (whichever are open). */
function broadcast(): void {
  chrome.runtime.sendMessage({ target: 'ui', type: 'state', state: state() }).catch(() => {
    // Nobody is listening; that's fine.
  });
}

onRecordingChange(broadcast);
onBridgeChange(broadcast);
onSenderChange(broadcast);

listen('offscreen', offscreenRequestSchema, async (msg) => {
  switch (msg.type) {
    case 'rec.start':
      await startRecording(msg);
      return state();
    case 'rec.pause':
      pauseRecording();
      return state();
    case 'rec.resume':
      resumeRecording();
      return state();
    case 'rec.stop': {
      const rec = await stopRecording();
      return rec ? { id: rec.id, name: rec.name } : null;
    }
    case 'rec.discard':
      discardRecording();
      return state();
    case 'rec.marker':
      addMarker(msg.label);
      return state();
    case 'state':
      return state();
    case 'share': {
      const link = await shareRecording(msg.recordingId);
      return { url: link.url, slug: link.slug };
    }
    case 'signal.wake':
      await wake();
      return true;
    case 'sync':
      await sync();
      return state();
    case 'bridge.pair':
      pair(msg.code, msg.port);
      return state();
    case 'bridge.unpair':
      unpair();
      return state();
    case 'links':
      return deviceLinks();
    case 'link.keepSharing':
      await setKeepSharing(msg.slug, msg.value);
      return state();
    case 'e2e.seed': {
      if (!E2E) throw new Error('Test hooks are disabled in this build.');
      const bytes = new Uint8Array(msg.size);
      for (let i = 0; i < msg.size; i++) bytes[i] = (i * 31 + 7) & 0xff;
      const id = crypto.randomUUID();
      await store.save({
        id,
        name: msg.name,
        createdAt: Date.now(),
        durationMs: 1000,
        mime: 'video/webm',
        size: msg.size,
        markers: [{ atMs: 0, label: 'Seeded' }],
        blob: new Blob([bytes], { type: 'video/webm' }),
        thumb: null,
      });
      return { id };
    }
  }
});

connectBridge();
void sync();
