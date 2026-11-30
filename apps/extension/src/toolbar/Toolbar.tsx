import { formatDuration } from '@cuecast/core';
import {
  CloseIcon,
  LibraryIcon,
  MicIcon,
  MicOffIcon,
  RECORDER_FLOAT_SIZE,
  RecorderWidget,
} from '@cuecast/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TOOLBAR_PORT } from '../shared/config';
import { NARROW, screenLeft } from '../shared/float-width';
// Types only: the schemas would add the validation library to every page.
import type { ExtState, ToolbarEvent, ToolbarRequest } from '../shared/messages';
import { dress, pipApi } from './float';

const KEEP_AWAKE_MS = 20_000;

/**
 * The toolbar the extension icon puts into a page: record, microphone, library, close. Pressing
 * record floats the recording controls above every window, then Chrome asks what to share. The
 * recording itself runs in the extension, so leaving this page never stops it.
 */
export function Toolbar({ onClose }: { onClose: () => void }) {
  const [mic, setMic] = useState(false);
  const [allowed, setAllowed] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Between pressing record and the recording ending, the toolbar leaves the page. */
  const [session, setSession] = useState(false);
  const [pip, setPip] = useState<Window | null>(null);
  const [state, setState] = useState<ExtState | null>(null);
  const port = useRef<chrome.runtime.Port | null>(null);
  const float = useRef<Window | null>(null);
  const started = useRef(false);
  /** The latest sound level, read by the indicator on its own clock. */
  const level = useRef(0);

  const closeFloat = useCallback(() => {
    const win = float.current;
    float.current = null;
    setPip(null);
    win?.close();
  }, []);

  const onEvent = useRef<(e: ToolbarEvent) => void>(() => {});
  onEvent.current = (e) => {
    if (e.type === 'level') {
      level.current = e.level;
    } else if (e.type === 'mic') {
      setMic(e.mic);
      setAllowed(e.allowed);
      if (e.allowed) setError(null);
    } else if (e.type === 'failed') {
      closeFloat();
      setSession(false);
      setError(e.message);
    } else {
      setState(e.state);
      const r = e.state.recording;
      if (r === 'recording' || r === 'paused') started.current = true;
      // Saved or discarded: the toolbar has done its job.
      else if (r === 'idle' && started.current) {
        closeFloat();
        onClose();
      }
    }
  };

  const post = useCallback(
    (msg: ToolbarRequest) => {
      try {
        if (!port.current) {
          const p = chrome.runtime.connect({ name: TOOLBAR_PORT });
          p.onMessage.addListener((m) => onEvent.current(m as ToolbarEvent));
          p.onDisconnect.addListener(() => {
            port.current = null;
            // The service worker restarted: say again that the controls are floating.
            if (float.current) post({ type: 'floating', value: true });
          });
          port.current = p;
        }
        port.current.postMessage(msg);
      } catch {
        closeFloat();
        setSession(false);
        setError('Cuecast was updated. Reload this page and try again.');
      }
    },
    [closeFloat],
  );

  useEffect(() => {
    post({ type: 'hello' });
    // Back from allowing the microphone in another tab.
    const refresh = () => document.visibilityState === 'visible' && post({ type: 'hello' });
    document.addEventListener('visibilitychange', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      const p = port.current;
      port.current = null;
      p?.disconnect();
    };
  }, [post]);

  useEffect(() => {
    if (!session) return;
    const t = setInterval(() => post({ type: 'ping' }), KEEP_AWAKE_MS);
    return () => clearInterval(t);
  }, [session, post]);

  const record = async () => {
    if (mic && !allowed) {
      post({ type: 'mic', on: true });
      setError('Allow the microphone in the new tab, then press Record.');
      return;
    }
    setError(null);
    started.current = false;
    setState(null);
    // First, while this click still counts: Chrome only floats a window right after one.
    const win =
      (await pipApi()
        ?.requestWindow({
          width: NARROW,
          height: RECORDER_FLOAT_SIZE.height,
          preferInitialWindowPlacement: true,
        })
        .catch(() => null)) ?? null;
    if (win) {
      dress(win);
      win.addEventListener('pagehide', () => {
        if (float.current !== win) return;
        float.current = null;
        setPip(null);
        post({ type: 'floating', value: false });
      });
    }
    float.current = win;
    setPip(win);
    setSession(true);
    post({ type: 'record', mic, floating: !!win });
  };

  const control = (action: 'pause' | 'resume' | 'marker' | 'stop' | 'discard') => () =>
    post({ type: 'control', action });

  if (session) {
    const r = state?.recording;
    return pip
      ? createPortal(
          <RecorderWidget
            state={
              r === 'recording' || r === 'paused' ? r : r === 'stopping' ? 'saving' : 'starting'
            }
            time={formatDuration(state?.elapsedMs ?? 0)}
            onPause={control('pause')}
            onResume={control('resume')}
            onMarker={control('marker')}
            onDiscard={control('discard')}
            onStop={control('stop')}
            getLevel={() => level.current}
            widens
            onOpenChange={(open) => post({ type: 'widen', open, screenLeft: screenLeft(pip) })}
            className="h-screen"
          />,
          pip.document.body,
        )
      : null;
  }

  return (
    <>
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      <div
        className="bar"
        role="toolbar"
        aria-label="Cuecast"
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <button type="button" className="record" onClick={() => void record()}>
          <span className="dot" aria-hidden="true" />
          Record
        </button>
        <button
          type="button"
          className="icon"
          aria-label="Microphone"
          aria-pressed={mic}
          title={mic ? 'Microphone on' : 'Microphone off'}
          onClick={() => post({ type: 'mic', on: !mic })}
        >
          {mic ? <MicIcon /> : <MicOffIcon />}
        </button>
        <span className="line" aria-hidden="true" />
        <button
          type="button"
          className="icon"
          aria-label="Library"
          title="Library"
          onClick={() => post({ type: 'library' })}
        >
          <LibraryIcon />
        </button>
        <button type="button" className="icon" aria-label="Close" title="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
    </>
  );
}
