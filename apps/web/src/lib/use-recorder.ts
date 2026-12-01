'use client';

import type {
  BubblePosition,
  CaptureSource,
  Picture,
  RecorderState,
  SourceName,
  Sources,
  VideoQuality,
} from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { useEffect, useState } from 'react';
import {
  addMarker,
  discardRecording,
  isRecordingSupported,
  pauseRecording,
  resumeRecording,
  setCameraPosition,
  setSource,
  startRecording,
  stopRecording,
  useRecording,
} from './recording';

export interface RecorderOptions {
  source: CaptureSource;
  systemAudio: boolean;
  mic: boolean;
  micDeviceId?: string | undefined;
  camera?: boolean | undefined;
  quality?: VideoQuality | undefined;
}

export interface RecorderApi {
  state: RecorderState | 'starting';
  elapsedMs: number;
  markers: Marker[];
  supported: boolean;
  agent: string | null;
  sources: Sources;
  picture: Picture | null;
  cameraPosition: BubblePosition;
  setCameraPosition: (position: BubblePosition) => void;
  soundMissing: boolean;
  setSource: (source: SourceName, on: boolean) => Promise<boolean>;
  start: (opts: RecorderOptions) => Promise<void>;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  discard: () => void;
  addMarker: (label?: string) => void;
}

/** The page's view of the tab's shared recorder (see lib/recording.ts). */
export function useRecorder(): RecorderApi {
  const snap = useRecording();
  const [supported, setSupported] = useState(true);
  useEffect(() => setSupported(isRecordingSupported()), []);

  const safe = (fn: () => unknown) => () => {
    try {
      fn();
    } catch {
      // The UI only shows these controls while recording; a race with "Stop sharing" is harmless.
    }
  };

  return {
    state: snap.state,
    elapsedMs: snap.elapsedMs,
    markers: snap.markers,
    agent: snap.agent,
    sources: snap.sources,
    picture: snap.picture,
    cameraPosition: snap.cameraPosition,
    setCameraPosition,
    soundMissing: snap.soundMissing,
    setSource,
    supported,
    start: (opts) => startRecording(opts),
    pause: safe(pauseRecording),
    resume: safe(resumeRecording),
    stop: safe(() => void stopRecording()),
    discard: safe(discardRecording),
    addMarker: (label?: string) => {
      try {
        addMarker(label);
      } catch {
        // Not recording any more.
      }
    },
  };
}
