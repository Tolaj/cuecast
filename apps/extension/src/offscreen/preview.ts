import { drawFace, videoFrames } from '@cuecast/core';

/**
 * The camera preview on the start toolbar. The page the toolbar sits in can't use the extension's
 * camera permission, so the camera is opened here and small pictures are sent to the toolbar.
 */
const SIZE = 320;
/** About 15 pictures a second, in the camera's microseconds. */
const EVERY_US = 62_000;
/** The toolbar asks again while it shows the preview. If it stops asking, so does the camera. */
const GIVE_UP_MS = 25_000;

let wanted = false;
let live: { stream: MediaStream; reader: ReadableStreamDefaultReader<VideoFrame> } | null = null;
let opening: Promise<void> | null = null;
let giveUp: ReturnType<typeof setTimeout> | null = null;

export function stopPreview(): void {
  wanted = false;
  if (giveUp) clearTimeout(giveUp);
  giveUp = null;
  const old = live;
  live = null;
  if (!old) return;
  void old.reader.cancel().catch(() => {});
  for (const t of old.stream.getTracks()) t.stop();
}

/** Starts the preview, or keeps it going. Rejects if the camera can't be opened. */
export function startPreview(send: (jpegBase64: string) => void): Promise<void> {
  wanted = true;
  if (giveUp) clearTimeout(giveUp);
  giveUp = setTimeout(stopPreview, GIVE_UP_MS);
  if (live) return Promise.resolve();
  opening ??= open(send).finally(() => {
    opening = null;
  });
  return opening;
}

async function open(send: (jpegBase64: string) => void): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  });
  const track = stream.getVideoTracks()[0];
  // Switched off while Chrome was opening the camera.
  if (!wanted || !track) {
    for (const t of stream.getTracks()) t.stop();
    return;
  }
  const reader = videoFrames(track);
  live = { stream, reader };
  void pump(reader, send).catch(() => {});
}

async function pump(
  reader: ReadableStreamDefaultReader<VideoFrame>,
  send: (jpegBase64: string) => void,
): Promise<void> {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const g = canvas.getContext('2d')!;
  let last = -EVERY_US;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    if (value.timestamp - last < EVERY_US) {
      value.close();
      continue;
    }
    last = value.timestamp;
    // Outside the circle stays black; the toolbar cuts it round.
    drawFace(g, value, 0, 0, SIZE);
    value.close();
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 });
    const bytes = new Uint8Array(await jpeg.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    if (live?.reader === reader) send(btoa(binary));
  }
}
