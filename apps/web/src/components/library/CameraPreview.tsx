'use client';

import { bubbleRect, isCameraSupported } from '@cuecast/core';
import { cx, useCircleDrag } from '@cuecast/ui';
import { useEffect, useRef, useState } from 'react';
import { saveCameraPosition, useRecordingPrefs } from '@/lib/recording-prefs';

export const RELEASE_CAMERA = 'cuecast:release-camera';
export const RETURN_CAMERA = 'cuecast:return-camera';

/**
 * Your camera as the circle that will be drawn in the recording, live, over the page while
 * the camera is on and nothing is recording; once recording, the recorded picture shows it. Drag it where you want it.
 */
export function CameraPreview({ recording }: { recording: boolean }) {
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
    const sync = () => setVisible(!document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  // Only before recording: the recording draws the circle itself, and the live preview shows it.
  const on = visible && supported && prefs.camera && !held && !recording;

  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | undefined;
    let gone = false;
    navigator.mediaDevices
      .getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30 } },
      })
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
  }, [on, update]);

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

  const position = prefs.cameraPosition;
  const circle = bubbleRect(box.width, box.height, position);
  const { handlers, dragging } = useCircleDrag(
    () => {
      const outer = stage.current!.getBoundingClientRect();
      const first = bubbleRect(box.width, box.height, { x: 0, y: 0 });
      const last = bubbleRect(box.width, box.height, { x: 1, y: 1 });
      return {
        left: outer.left + first.x,
        top: outer.top + first.y,
        width: last.x - first.x,
        height: last.y - first.y,
      };
    },
    position,
    (to) => saveCameraPosition(to),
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
