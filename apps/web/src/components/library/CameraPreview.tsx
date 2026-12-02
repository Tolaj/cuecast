'use client';

import {
  CAMERA_VIDEO,
  COVER,
  bubbleRect,
  captureStage,
  isCameraSupported,
  type Stage,
} from '@cuecast/core';
import { cx, useCircleDrag } from '@cuecast/ui';
import { useEffect, useRef, useState } from 'react';
import { rememberCameraSpot } from '@/lib/camera-spot';
import { liveCameraTrack } from '@/lib/recording';
import { saveCameraPosition, useRecordingPrefs } from '@/lib/recording-prefs';
import type { RecorderApi } from '@/lib/use-recorder';

export const RELEASE_CAMERA = 'cuecast:release-camera';
export const RETURN_CAMERA = 'cuecast:return-camera';

/**
 * Your camera as a circle over the page, live: where it will be drawn in the recording, and where
 * it is drawn in it while recording, exactly under the recording's own circle (which is a little
 * larger and hides it), so a recorded screen that has this page on it shows one circle, not two.
 * Drag it where you want it.
 */
export function CameraPreview({ recorder }: { recorder: RecorderApi }) {
  const live = recorder.state !== 'idle' && recorder.state !== 'starting';
  const recordingCamera = live && recorder.sources.camera === true;
  const [prefs, update] = useRecordingPrefs();
  const ref = useRef<HTMLVideoElement>(null);
  const [supported, setSupported] = useState(false);
  useEffect(() => setSupported(isCameraSupported()), []);
  // The recording takes the camera over, so the preview lets go of it while one starts.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const hold = () => setHeld(true);
    const free = () => setHeld(false);
    window.addEventListener(RELEASE_CAMERA, hold);
    window.addEventListener(RETURN_CAMERA, free);
    return () => {
      window.removeEventListener(RELEASE_CAMERA, hold);
      window.removeEventListener(RETURN_CAMERA, free);
    };
  }, []);
  // Nothing to show while the tab is out of sight, so the camera is let go (and its light goes off).
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const sync = () => setVisible(!document.hidden && document.hasFocus());
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('blur', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('blur', sync);
    };
  }, []);
  // While recording it shows the recording's own camera, so nothing is opened twice.
  const on = visible && (live ? recordingCamera : supported && prefs.camera && !held);

  useEffect(() => {
    if (!on || !live) return;
    // The recorder's camera may not exist yet when recording turns live (or be replaced later), so
    // keep looking until the video shows the current track.
    let shown: MediaStreamTrack | null = null;
    const attach = () => {
      const track = liveCameraTrack();
      const v = ref.current;
      if (!track || !v || track === shown) return;
      shown = track;
      v.srcObject = new MediaStream([track]);
      void v.play().catch(() => {});
    };
    attach();
    const again = setInterval(attach, 250);
    return () => {
      clearInterval(again);
      if (ref.current) ref.current.srcObject = null;
    };
  }, [on, live]);

  useEffect(() => {
    if (!on || live) return;
    let stream: MediaStream | undefined;
    let gone = false;
    navigator.mediaDevices
      .getUserMedia({ video: CAMERA_VIDEO })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = ref.current;
        if (v) {
          v.srcObject = s;
          void v.play().catch(() => {});
        }
      })
      // Taken away since it was allowed: switch it off rather than show an empty box.
      .catch(() => update({ camera: false }));
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [on, live, update]);

  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const watch = new ResizeObserver(() =>
      setBox({ width: el.clientWidth, height: el.clientHeight }),
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [on]);

  // The recorded picture's place in this page's pixels (a recorded tab is the page itself).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const again = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(again);
  }, [live]);
  const picture = recorder.picture;
  const area: Stage = (() => {
    void tick;
    const page = { left: 0, top: 0, width: box.width, height: box.height };
    if (!live || !picture || typeof window === 'undefined') return page;
    return captureStage(picture.surface, picture, {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
      screenX: window.screenX,
      screenY: window.screenY,
      screen: window.screen,
    });
  })();

  const position = live ? recorder.cameraPosition : prefs.cameraPosition;
  const rect = bubbleRect(area.width, area.height, position);
  // While recording, the recording's own circle is a touch larger and hides this one, so the two
  // never show an edge; before it, this is the circle and sets the size the recording uses.
  const size = live ? rect.size / COVER : rect.size;
  const inset = (rect.size - size) / 2;
  const circle = { x: area.left + rect.x + inset, y: area.top + rect.y + inset, size };
  const placed = supported && prefs.camera && !live && box.width > 0;
  useEffect(() => {
    // Kept while the preview lets go of the camera for a recording to start: that is when it is read.
    if (placed) rememberCameraSpot({ left: circle.x, top: circle.y, size: circle.size });
    else if (!live) rememberCameraSpot(null);
  }, [placed, live, circle.x, circle.y, circle.size]);
  const { handlers, dragging } = useCircleDrag(
    () => {
      const first = bubbleRect(area.width, area.height, { ...position, x: 0, y: 0 });
      const last = bubbleRect(area.width, area.height, { ...position, x: 1, y: 1 });
      return {
        left: area.left + first.x + inset,
        top: area.top + first.y + inset,
        width: last.x - first.x,
        height: last.y - first.y,
      };
    },
    position,
    (to) => (live ? recorder.setCameraPosition({ ...position, ...to }) : saveCameraPosition(to)),
  );

  if (!on) return null;
  // The camera sits as a circle where it will be in the recording, and can be moved there.
  return (
    <div ref={stage} className="pointer-events-none fixed inset-0 z-40">
      {
        <div
          {...handlers}
          role="img"
          aria-label="Your camera"
          title="Drag to move your camera"
          className={cx(
            'pointer-events-auto absolute touch-none overflow-hidden rounded-full bg-[#ECEAE5] shadow-[0_0_0_2px_#fff,0_6px_18px_rgb(0_0_0/0.25)]',
            dragging ? 'cursor-grabbing' : 'cursor-grab',
          )}
          style={{ left: circle.x, top: circle.y, width: circle.size, height: circle.size }}
        >
          <video
            ref={ref}
            muted
            playsInline
            className="pointer-events-none h-full w-full -scale-x-100 object-cover"
          />
        </div>
      }
    </div>
  );
}
