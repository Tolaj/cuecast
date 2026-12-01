import { E2E } from '../shared/config';
import { listen, offscreenRequestSchema, type ExtState } from '../shared/messages';
import { bridgeStatus, connectBridge, onBridgeChange, pair, unpair } from './bridge';
import { answerFeed, closeFeed, setFeedTrack } from './feed';
import { readPrefs, readSetup, writePrefs } from './prefs';
import { answerEarlier, recordsStatus, startRecords, syncRecords } from './records';
import {
  mirrorCamera,
  onPreviewCamera,
  previewScreen,
  startPreview,
  stopPreview,
  watchCamera,
} from './preview';
import {
  addMarker,
  getRecordingStatus,
  onRecordingCamera,
  onRecordingChange,
  onRecordingLevel,
  pauseRecording,
  resumeRecording,
  setCameraPosition,
  setSource,
  startRecording,
  stopRecording,
  discardRecording,
  drawScreen,
  store,
} from './recording';
import {
  deviceLinks,
  hostedCount,
  linkForRecording,
  onSenderChange,
  setLinkTitle,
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
    sources: r.sources,
    picture: r.picture,
    cameraPosition: r.cameraPosition ?? readPrefs().cameraPosition,
  };
}

/** Pushes state to the popup, library page and badge (whichever are open). */
function broadcast(): void {
  chrome.runtime.sendMessage({ target: 'ui', type: 'state', state: state() }).catch(() => {
    // Nobody is listening; that's fine.
  });
}

onRecordingChange(broadcast);
const sendFrame = (data: string) => {
  chrome.runtime.sendMessage({ target: 'ui', type: 'frame', data }).catch(() => {});
};
const sendScreen = (data: string) => {
  chrome.runtime.sendMessage({ target: 'ui', type: 'screen', data }).catch(() => {});
};
// So you can see yourself: the camera being recorded, or else the preview's.
let recorded: MediaStreamTrack | null = null;
let previewed: MediaStreamTrack | null = null;
onRecordingCamera((track) => {
  recorded = track;
  setFeedTrack(recorded ?? previewed);
  mirrorCamera(track, sendFrame);
});
onPreviewCamera((track) => {
  previewed = track;
  setFeedTrack(recorded ?? previewed);
});
// For the sound indicator in the floating controls.
onRecordingLevel((level) => {
  chrome.runtime.sendMessage({ target: 'ui', type: 'level', level }).catch(() => {});
});
onBridgeChange(broadcast);
onSenderChange(broadcast);

listen('offscreen', offscreenRequestSchema, async (msg) => {
  switch (msg.type) {
    case 'rec.start':
      stopPreview();
      await startRecording(msg);
      return state();
    case 'preview':
      if (msg.on) await startPreview(sendFrame);
      else stopPreview();
      return true;
    case 'camera.feed':
      return answerFeed(msg.id, msg.offer);
    case 'camera.feed.stop':
      closeFeed(msg.id);
      return true;
    case 'face.watch':
      watchCamera();
      return true;
    case 'screen.preview':
      previewScreen(drawScreen, sendScreen);
      return true;
    case 'camera.position':
      setCameraPosition(msg.position);
      return state();
    case 'rec.source':
      await setSource(msg.source, msg.on);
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
    case 'site.list':
      return Promise.all(
        (await store.list()).map(async (r) => ({
          id: r.id,
          name: r.name,
          createdAt: r.createdAt,
          durationMs: r.durationMs,
          size: r.size,
          mime: r.mime,
          codecMime: r.codecMime,
          markers: r.markers,
          thumb: r.thumb ? await dataUrl(r.thumb) : null,
        })),
      );
    case 'site.chunk': {
      const rec = await store.get(msg.id);
      if (!rec) throw new Error('That recording is no longer in the extension.');
      const part = rec.blob.slice(msg.offset, msg.offset + msg.length);
      return { size: rec.size, data: await base64(part) };
    }
    case 'rec.discard':
      discardRecording();
      return state();
    case 'rec.marker':
      addMarker(msg.label);
      return state();
    case 'state':
      return state();
    case 'prefs':
      if (msg.set) writePrefs(msg.set);
      return readSetup();
    case 'share': {
      const link = await shareRecording(msg.recordingId);
      return { url: link.url, slug: link.slug };
    }
    case 'signal.wake':
      // The viewer may be one of your own devices asking for a video: its link is new to us.
      await sync();
      await wake();
      return true;
    case 'sync':
      await sync();
      void syncRecords();
      return state();
    case 'site.rename': {
      const rec = await store.update(msg.id, { name: msg.name });
      if (!rec) throw new Error('That recording is no longer in the extension.');
      const link = linkForRecording(msg.id);
      if (link) await setLinkTitle(link.slug, msg.name).catch(() => {});
      return true;
    }
    case 'site.delete':
      await store.delete(msg.id);
      await sync();
      return true;
    case 'site.share': {
      const link = await shareRecording(msg.id);
      return { url: link.url, slug: link.slug };
    }
    case 'records.status':
      return recordsStatus();
    case 'records.earlier':
      answerEarlier(msg.answer);
      return true;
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
startRecords();

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? new Error('Could not read the thumbnail'));
    r.readAsDataURL(blob);
  });
}

async function base64(blob: Blob): Promise<string> {
  const url = await dataUrl(blob);
  return url.slice(url.indexOf(',') + 1);
}
