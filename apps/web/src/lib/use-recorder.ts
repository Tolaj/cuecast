'use client';

import {
  ScreenRecorder,
  defaultRecordingName,
  downloadBlob,
  extFor,
  makeThumbnail,
  safeFilename,
  type CaptureSource,
  type RecorderState,
  type RecordingResult,
  type StoredRecording,
} from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { saveRecording } from './library';
import { toast } from './toast';

export interface RecorderOptions {
  source: CaptureSource;
  systemAudio: boolean;
  mic: boolean;
}

export interface RecorderApi {
  state: RecorderState;
  elapsedMs: number;
  markers: Marker[];
  supported: boolean;
  start: (opts: RecorderOptions) => Promise<void>;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  addMarker: (label?: string) => void;
}

async function persist(result: RecordingResult): Promise<void> {
  if (!result.blob.size) {
    toast('Nothing was recorded.', 'warn');
    return;
  }
  const createdAt = Date.now();
  const rec: StoredRecording = {
    id: crypto.randomUUID(),
    name: defaultRecordingName(createdAt),
    createdAt,
    durationMs: result.durationMs,
    mime: result.mime,
    size: result.blob.size,
    markers: result.markers,
    blob: result.blob,
    thumb: await makeThumbnail(result.blob).catch(() => null),
  };
  try {
    await saveRecording(rec);
    toast('Saved in this browser.');
  } catch (e) {
    toast(
      `Couldn't save to this browser: ${(e as Error).message}. Downloading instead.`,
      'error',
      8000,
    );
    downloadBlob(rec.blob, `${safeFilename(rec.name)}.${extFor(rec.mime)}`);
  }
}

export function useRecorder(): RecorderApi {
  const [state, setState] = useState<RecorderState>('idle');
  const [elapsedMs, setElapsed] = useState(0);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [supported, setSupported] = useState(true);
  const recorderRef = useRef<ScreenRecorder | null>(null);

  useEffect(() => {
    setSupported(ScreenRecorder.isSupported());
    recorderRef.current = new ScreenRecorder({
      onStateChange: setState,
      onStop: (result) => {
        setMarkers([]);
        setElapsed(0);
        void persist(result);
      },
      onError: (e) => toast(`Recording error: ${e.message}`, 'error'),
    });
    return () => {
      const r = recorderRef.current;
      if (r && r.state !== 'idle') void r.stop();
    };
  }, []);

  // Tick the timer only while live, so idle tabs stay idle.
  useEffect(() => {
    if (state !== 'recording' && state !== 'paused') return;
    const id = setInterval(() => setElapsed(recorderRef.current?.elapsedMs ?? 0), 250);
    return () => clearInterval(id);
  }, [state]);

  const start = useCallback(async (opts: RecorderOptions) => {
    const r = recorderRef.current;
    if (!r) return;
    try {
      await r.start({ source: opts.source, systemAudio: opts.systemAudio, mic: opts.mic });
      setMarkers([]);
      if (r.micWasBlocked) {
        toast('Microphone blocked. Recording without it.', 'warn');
      }
    } catch (e) {
      const name = (e as DOMException).name;
      // Cancelling the picker isn't an error worth shouting about.
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        toast(`Couldn't start recording: ${(e as Error).message}`, 'error');
      }
    }
  }, []);

  const addMarker = useCallback((label?: string) => {
    const r = recorderRef.current;
    if (!r || (r.state !== 'recording' && r.state !== 'paused')) return;
    r.addMarker(label?.trim() || `Marker ${r.currentMarkers.length + 1}`);
    setMarkers([...r.currentMarkers]);
  }, []);

  return {
    state,
    elapsedMs,
    markers,
    supported,
    start,
    pause: () => recorderRef.current?.pause(),
    resume: () => recorderRef.current?.resume(),
    stop: () => void recorderRef.current?.stop().catch(() => {}),
    addMarker,
  };
}
