'use client';

import { DEFAULT_QUALITY, toQuality, type VideoQuality } from '@cuecast/core';
import { useCallback, useEffect, useState } from 'react';

/** What to record with, remembered in this browser. */
export interface RecordingPrefs {
  systemAudio: boolean;
  mic: boolean;
  /** Null: the browser's default microphone. */
  micDeviceId: string | null;
  camera: boolean;
  quality: VideoQuality;
}

const KEY = 'cuecast:rec-prefs';
const DEFAULT_PREFS: RecordingPrefs = {
  systemAudio: true,
  mic: false,
  micDeviceId: null,
  camera: false,
  quality: DEFAULT_QUALITY,
};

export function loadPrefs(): RecordingPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<RecordingPrefs>;
    return {
      systemAudio: saved.systemAudio ?? DEFAULT_PREFS.systemAudio,
      mic: saved.mic ?? DEFAULT_PREFS.mic,
      micDeviceId: saved.micDeviceId ?? null,
      camera: saved.camera ?? DEFAULT_PREFS.camera,
      quality: toQuality(saved.quality?.resolution, saved.quality?.frameRate),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function useRecordingPrefs(): [RecordingPrefs, (patch: Partial<RecordingPrefs>) => void] {
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  useEffect(() => setPrefs(loadPrefs()), []);
  const update = useCallback((patch: Partial<RecordingPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Private windows may refuse to store it; the choice still holds until reload.
      }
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
