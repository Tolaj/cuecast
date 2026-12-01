import { FRAME_RATES, RESOLUTIONS, formatDuration, resolutionLabel } from '@cuecast/core';
import {
  CameraIcon,
  CameraOffIcon,
  ChevronDownIcon,
  CloseIcon,
  LibraryIcon,
  MicIcon,
  MicOffIcon,
  RECORDER_SIZE,
  RecorderWidget,
  SpeakerIcon,
  SpeakerOffIcon,
} from '@cuecast/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TOOLBAR_PORT } from '../shared/config';
import { planResize } from '../shared/float-size';
// Types only: the schemas would add the validation library to every page.
import type { ExtState, RecPrefs, Setup, ToolbarEvent, ToolbarRequest } from '../shared/messages';
import { dress, pipApi } from './float';
import { CameraPreview, drawFrame } from './CameraPreview';
import { Menu, type MenuGroup } from './Menu';

const KEEP_AWAKE_MS = 20_000;
/** How often to ask again while waiting for Chrome's permission. */
const ASK_AGAIN_MS = 2_000;
/** How often the preview says it is still being watched. */
const STILL_WATCHING_MS = 10_000;
const HEIGHTS = { closed: RECORDER_SIZE.height, open: RECORDER_SIZE.openHeight };

/**
 * The toolbar the extension icon puts into a page: record, what to record with (microphone,
 * camera, sound, quality), library and close. Pressing record floats the recording controls above
 * every window, then Chrome asks what to share. The recording itself runs in the extension, so
 * leaving this page never stops it.
 */
export function Toolbar({ onClose }: { onClose: () => void }) {
  /** The choices and permissions, kept by the extension. Null until it answers. */
  const [setup, setSetup] = useState<Setup | null>(null);
  const [menu, setMenu] = useState<'mic' | 'quality' | null>(null);
  /** The floating window's second row sits under the first: no room above. */
  const [growsDown, setGrowsDown] = useState(false);
  const down = useRef(false);
  const preview = useRef<HTMLCanvasElement>(null);
  /** Chrome said yes for this a moment ago. If it doesn't stay, it was "Allow this time". */
  const granted = useRef<'mic' | 'camera' | null>(null);
  /** `starting` until the first picture arrives. */
  const [picture, setPicture] = useState<'starting' | 'live' | 'failed'>('starting');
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
    if (e.type === 'frame') {
      const canvas = preview.current;
      if (canvas) void drawFrame(canvas, e.data).then(() => setPicture('live'));
    } else if (e.type === 'granted') {
      granted.current = e.device;
    } else if (e.type === 'preview-failed') {
      setPicture('failed');
    } else if (e.type === 'level') {
      level.current = e.level;
    } else if (e.type === 'setup') {
      setSetup(e.setup);
      const { prefs, allowed } = e.setup;
      const lost = granted.current;
      if (lost && !allowed[lost]) {
        granted.current = null;
        const name = lost === 'mic' ? 'microphone' : 'camera';
        setError(
          `“Allow this time” ended when that window closed, so the ${name} is off. Click its button and choose “Allow while visiting the site”.`,
        );
      } else if ((!prefs.mic || allowed.mic) && (!prefs.camera || allowed.camera)) setError(null);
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
    // Back from allowing the microphone or camera in another tab.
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

  // A click anywhere else on the page closes the menu.
  useEffect(() => {
    if (!menu) return;
    const outside = (e: Event) => {
      if (!(e.target as Element).hasAttribute?.('data-cuecast-toolbar')) setMenu(null);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [menu]);

  const prefs = setup?.prefs;
  // Chosen, but Chrome hasn't allowed it: it isn't really on.
  const micWaiting = !!prefs?.mic && !setup?.allowed.mic;
  const cameraWaiting = !!prefs?.camera && !setup?.allowed.camera;
  const micOn = !!prefs?.mic && !micWaiting;
  const cameraOn = !!prefs?.camera && !cameraWaiting;
  const waitingFor = cameraWaiting ? 'camera' : micWaiting ? 'microphone' : null;

  // You see yourself before recording. Once it starts, the camera is drawn into the video, and a
  // second picture on the page would be recorded too.
  const previewing = cameraOn && !session;
  useEffect(() => {
    if (!previewing) return;
    setPicture('starting');
    // Only while the page can be seen, so the camera isn't left on behind another tab.
    const tellIfWatching = () =>
      post({ type: 'preview', on: document.visibilityState === 'visible' });
    tellIfWatching();
    const t = setInterval(tellIfWatching, STILL_WATCHING_MS);
    document.addEventListener('visibilitychange', tellIfWatching);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tellIfWatching);
      // Closing the toolbar drops the connection, which stops the camera by itself.
      if (port.current) post({ type: 'preview', on: false });
    };
  }, [previewing, post]);

  // "Allow this time" ends by itself, and a permission can change in another tab.
  useEffect(() => {
    if (session || (!prefs?.mic && !prefs?.camera)) return;
    const t = setInterval(() => post({ type: 'hello' }), ASK_AGAIN_MS);
    return () => clearInterval(t);
  }, [session, prefs?.mic, prefs?.camera, post]);

  const choose = (set: Partial<RecPrefs>) => {
    // Shown at once; the extension's answer confirms it.
    setSetup((s) => s && { ...s, prefs: { ...s.prefs, ...set } });
    post({ type: 'prefs', set });
  };

  const record = async () => {
    if (micWaiting || cameraWaiting) {
      post({ type: 'allow', device: micWaiting ? 'mic' : 'camera' });
      const name = micWaiting ? 'microphone' : 'camera';
      setError(
        `In the window that opened, choose “Allow while visiting the site” for the ${name}, then press Record.`,
      );
      return;
    }
    setMenu(null);
    setError(null);
    started.current = false;
    setState(null);
    // First, while this click still counts: Chrome only floats a window right after one.
    const win =
      (await pipApi()
        ?.requestWindow({
          width: RECORDER_SIZE.width,
          height: RECORDER_SIZE.height,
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
    down.current = false;
    setGrowsDown(false);
    post({ type: 'record', floating: !!win });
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
            sources={state?.sources}
            onSource={(source, on) => post({ type: 'source', source, on })}
            growsDown={growsDown}
            onOpenChange={(open) => {
              const plan = planResize(pip, open, HEIGHTS, down.current);
              down.current = plan.down;
              setGrowsDown(plan.down);
              post({ type: 'resize', ...plan });
            }}
            className="h-screen"
          />,
          pip.document.body,
        )
      : null;
  }

  const microphones = setup?.microphones ?? [];
  const chosen = microphones.find((m) => m.id === prefs?.micDeviceId) ?? microphones[0];
  const micGroups: MenuGroup[] = [
    {
      title: 'Microphone',
      items: [
        ...(setup && !setup.allowed.mic
          ? [
              {
                key: 'allow',
                label: 'Allow the microphone to choose one',
                onSelect: () => post({ type: 'allow', device: 'mic' }),
              },
            ]
          : microphones.map((m) => ({
              key: m.id,
              label: m.label,
              checked: !!prefs?.mic && m.id === chosen?.id,
              onSelect: () => choose({ mic: true, micDeviceId: m.id }),
            }))),
        {
          key: 'none',
          label: 'No microphone',
          checked: !prefs?.mic,
          onSelect: () => choose({ mic: false }),
        },
      ],
    },
  ];
  const resolution = prefs?.resolution ?? 'original';
  const frameRate = prefs?.frameRate ?? 30;
  const quality = `${resolutionLabel(resolution)}${frameRate === 60 ? ' · 60' : ''}`;
  const qualityGroups: MenuGroup[] = [
    {
      title: 'Resolution',
      items: RESOLUTIONS.map((r) => ({
        key: r,
        label: resolutionLabel(r),
        checked: r === resolution,
        onSelect: () => choose({ resolution: r }),
      })),
    },
    {
      title: 'Frame rate',
      items: FRAME_RATES.map((f) => ({
        key: String(f),
        label: `${f} fps`,
        checked: f === frameRate,
        onSelect: () => choose({ frameRate: f }),
      })),
    },
  ];

  return (
    <>
      {previewing && <CameraPreview ref={preview} picture={picture} />}
      {!menu && (error || waitingFor) && (
        <p className="note" role="alert">
          {error ??
            `Chrome hasn’t allowed the ${waitingFor} yet. Click its button and choose “Allow while visiting the site”.`}
        </p>
      )}
      {menu && (
        <Menu
          key={menu}
          label={menu === 'mic' ? 'Microphone' : 'Video quality'}
          groups={menu === 'mic' ? micGroups : qualityGroups}
          onClose={() => setMenu(null)}
        />
      )}
      <div
        className="bar"
        role="toolbar"
        aria-label="Cuecast"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          if (menu) setMenu(null);
          else onClose();
        }}
      >
        <button type="button" className="record" onClick={() => void record()}>
          <span className="dot" aria-hidden="true" />
          Record
        </button>
        <span className="split" data-on={micOn}>
          <button
            type="button"
            className="icon"
            aria-label="Microphone"
            aria-pressed={micOn}
            title={micOn ? 'Microphone on' : 'Microphone off'}
            onClick={() =>
              micWaiting ? post({ type: 'allow', device: 'mic' }) : choose({ mic: !prefs?.mic })
            }
          >
            {micOn ? <MicIcon /> : <MicOffIcon />}
          </button>
          <button
            type="button"
            className="more"
            aria-label="Choose microphone"
            aria-haspopup="menu"
            aria-expanded={menu === 'mic'}
            title="Choose microphone"
            onClick={() => {
              setMenu(menu === 'mic' ? null : 'mic');
              // Devices come and go: ask again each time.
              post({ type: 'hello' });
            }}
          >
            <ChevronDownIcon width={13} height={13} />
          </button>
        </span>
        <button
          type="button"
          className="icon"
          aria-label="Camera"
          aria-pressed={cameraOn}
          title={cameraOn ? 'Camera on' : 'Camera off'}
          onClick={() =>
            cameraWaiting
              ? post({ type: 'allow', device: 'camera' })
              : choose({ camera: !prefs?.camera })
          }
        >
          {cameraOn ? <CameraIcon /> : <CameraOffIcon />}
        </button>
        <button
          type="button"
          className="icon"
          aria-label="Tab and system sound"
          aria-pressed={prefs?.systemAudio ?? true}
          title={
            (prefs?.systemAudio ?? true) ? 'Tab and system sound on' : 'Tab and system sound off'
          }
          onClick={() => choose({ systemAudio: !(prefs?.systemAudio ?? true) })}
        >
          {(prefs?.systemAudio ?? true) ? <SpeakerIcon /> : <SpeakerOffIcon />}
        </button>
        <button
          type="button"
          className="quality"
          aria-label={`Video quality: ${quality}`}
          aria-haspopup="menu"
          aria-expanded={menu === 'quality'}
          title="Video quality"
          onClick={() => setMenu(menu === 'quality' ? null : 'quality')}
        >
          {quality}
          <ChevronDownIcon width={13} height={13} />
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
