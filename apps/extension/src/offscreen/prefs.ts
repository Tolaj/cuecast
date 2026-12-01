import { BOTTOM_LEFT, toQuality, type BubblePosition } from '@cuecast/core';
import type { RecPrefs, Setup } from '../shared/messages';

/**
 * What to record with, chosen on the toolbar or in the popup and kept here, in the extension's own
 * storage. The microphone and sound keys are the popup's.
 */
const key = (name: string) => `cuecast:pref:${name}`;
const flag = (name: string, initial: boolean) => {
  const raw = localStorage.getItem(key(name));
  return raw === null ? initial : raw === '1';
};

function readPosition(): BubblePosition {
  const [x, y] = (localStorage.getItem(key('cameraPosition')) ?? '').split(',').map(Number);
  const ok = (n: number | undefined): n is number => n !== undefined && n >= 0 && n <= 1;
  return ok(x) && ok(y) ? { x, y } : BOTTOM_LEFT;
}

export function readPrefs(): RecPrefs {
  const quality = toQuality(
    localStorage.getItem(key('resolution')),
    localStorage.getItem(key('fps')),
  );
  return {
    mic: flag('mic', false),
    micDeviceId: localStorage.getItem(key('micDevice')),
    camera: flag('camera', false),
    cameraPosition: readPosition(),
    systemAudio: flag('audio', true),
    ...quality,
  };
}

export function writePrefs(set: Partial<RecPrefs>): void {
  const flags = { mic: 'mic', camera: 'camera', systemAudio: 'audio' } as const;
  for (const [field, name] of Object.entries(flags)) {
    const value = set[field as keyof typeof flags];
    if (value !== undefined) localStorage.setItem(key(name), value ? '1' : '0');
  }
  if (set.cameraPosition)
    localStorage.setItem(key('cameraPosition'), `${set.cameraPosition.x},${set.cameraPosition.y}`);
  if (set.micDeviceId) localStorage.setItem(key('micDevice'), set.micDeviceId);
  if (set.resolution) localStorage.setItem(key('resolution'), set.resolution);
  if (set.frameRate) localStorage.setItem(key('fps'), String(set.frameRate));
}

async function granted(name: 'microphone' | 'camera'): Promise<boolean> {
  const status = await navigator.permissions
    .query({ name: name as PermissionName })
    .catch(() => null);
  return status?.state === 'granted';
}

/** The choices, what Chrome has allowed, and the microphones there are to choose from. */
export async function readSetup(): Promise<Setup> {
  const [mic, camera] = await Promise.all([granted('microphone'), granted('camera')]);
  // Chrome names devices only once the microphone is allowed.
  const devices = mic ? await navigator.mediaDevices.enumerateDevices().catch(() => []) : [];
  return {
    prefs: readPrefs(),
    allowed: { mic, camera },
    microphones: devices
      .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` })),
  };
}
