'use client';

import { isCameraSupported } from '@cuecast/core';
import { useEffect, useRef, useState } from 'react';
import { useRecordingPrefs } from '@/lib/recording-prefs';

export const RELEASE_CAMERA = 'cuecast:release-camera';
export const RETURN_CAMERA = 'cuecast:return-camera';

/**
 * Your camera, live, over the card while the camera is switched on and nothing is recording, so
 * you see yourself before you start. It fills the box it lies in.
 */
export function CameraPreview() {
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
  const on = supported && prefs.camera && !held && visible;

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

  if (!on) return null;
  return (
    <div className="absolute inset-0 z-10 bg-[#ECEAE5]">
      <video
        ref={ref}
        muted
        playsInline
        aria-label="Your camera"
        className="h-full w-full -scale-x-100 object-cover"
      />
      <span className="absolute left-3 top-3 rounded-full bg-[#14152E]/75 px-3 py-1 text-xs font-medium text-white">
        Camera preview
      </span>
    </div>
  );
}
