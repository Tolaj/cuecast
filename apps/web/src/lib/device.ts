'use client';

const KEY = 'cuecast:deviceId';

/**
 * A random id for this browser profile. Links remember which device holds their recording, so a
 * tab only hosts links it can actually serve. It identifies nothing about the person.
 */
export function getDeviceId(): string {
  let id = localStorage.getItem(KEY);
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY, id);
  }
  return id;
}
