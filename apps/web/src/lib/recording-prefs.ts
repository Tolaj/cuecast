'use client';

import {
  BOTTOM_LEFT,
  DEFAULT_QUALITY,
  toQuality,
  type BubblePosition,
  type VideoQuality,
} from '@cuecast/core';
import { useCallback, useEffect, useState } from 'react';

/** What to record with, remembered in this browser. */
export interface RecordingPrefs {
  systemAudio: boolean;
  mic: boolean;
  /** Null: the browser's default microphone. */
  micDeviceId: string | null;
  camera: boolean;
  /** Where the camera's circle was last put. */
  cameraPosition: BubblePosition;
  quality: VideoQuality;
}

const KEY = 'cuecast:rec-prefs';
const DEFAULT_PREFS: RecordingPrefs = {
  systemAudio: true,
  mic: false,
  micDeviceId: null,
  camera: false,
  cameraPosition: BOTTOM_LEFT,
  quality: DEFAULT_QUALITY,
};

const share = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 1;

export function loadPrefs(): RecordingPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<RecordingPrefs>;
    return {
      systemAudio: saved.systemAudio ?? DEFAULT_PREFS.systemAudio,
      mic: saved.mic ?? DEFAULT_PREFS.mic,
      micDeviceId: saved.micDeviceId ?? null,
      camera: saved.camera ?? DEFAULT_PREFS.camera,
      cameraPosition:
        share(saved.cameraPosition?.x) && share(saved.cameraPosition?.y)
          ? saved.cameraPosition!
          : DEFAULT_PREFS.cameraPosition,
      quality: toQuality(saved.quality?.resolution, saved.quality?.frameRate),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const CHANGED = 'cuecast:rec-prefs-changed';

function savePrefs(prefs: RecordingPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Private windows may refuse to store it; the choice still holds until reload.
  }
  // Other parts of the page (the camera preview) follow the choices.
  queueMicrotask(() => window.dispatchEvent(new Event(CHANGED)));
}

/** Moved while recording, outside the choices the record bar holds. */
export function saveCameraPosition(cameraPosition: BubblePosition): void {
  savePrefs({ ...loadPrefs(), cameraPosition });
}

export function useRecordingPrefs(): [RecordingPrefs, (patch: Partial<RecordingPrefs>) => void] {
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  useEffect(() => {
    setPrefs(loadPrefs());
    const follow = () =>
      setPrefs((cur) => {
        const saved = loadPrefs();
        return JSON.stringify(saved) === JSON.stringify(cur) ? cur : saved;
      });
    window.addEventListener(CHANGED, follow);
    return () => window.removeEventListener(CHANGED, follow);
  }, []);
  const update = useCallback((patch: Partial<RecordingPrefs>) => {
    setPrefs((current) => {
      // The camera may have been moved since these were read.
      const next = { ...current, cameraPosition: loadPrefs().cameraPosition, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);
  return [prefs, update];
}

export interface Microphone {
  id: string;
  label: string;
}

/**
 * The microphones to choose from. Browsers name them only after the person has allowed one, so
 * this asks when needed. `blocked` means they refused.
 */
export async function listMicrophones(): Promise<Microphone[] | 'blocked'> {
  const list = async () =>
    (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'audioinput' && d.deviceId !== 'communications',
    );
  let devices = await list();
  if (!devices.some((d) => d.label)) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const t of stream.getTracks()) t.stop();
    } catch {
      return 'blocked';
    }
    devices = await list();
  }
  return devices.map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
}
