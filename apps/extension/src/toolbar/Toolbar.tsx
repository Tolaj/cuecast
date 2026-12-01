import { FRAME_RATES, RESOLUTIONS, formatDuration, resolutionLabel } from '@cuecast/core';
import {
  CameraIcon,
  CameraOffIcon,
  ChevronDownIcon,
  CloseIcon,
  LibraryIcon,
  MicIcon,
  MicOffIcon,
  NO_SOUND_WARNING,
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
/** How often to check that Chrome still allows what is switched on. */
const ASK_AGAIN_MS = 2_000;
/** A permission that goes this soon after being given was "Allow this time". */
const ONE_TIME_WITHIN_MS = 30_000;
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
  const granted = useRef<{ device: 'mic' | 'camera'; at: number } | null>(null);
  /** `starting` until the first picture arrives. */
  const [picture, setPicture] = useState<'starting' | 'live' | 'failed'>('starting');
  const [error, setError] = useState<string | null>(null);
  /** Between pressing record and the recording ending, the toolbar leaves the page. */
  const [session, setSession] = useState(false);
  const [pip, setPip] = useState<Window | null>(null);
  const [state, setState] = useState<ExtState | null>(null);
  const port = useRef<chrome.runtime.Port | null>(null);
  const float = useRef<Window | null>(null);
  /** Where the floating window's widget goes. */
  const mount = useRef<HTMLElement | null>(null);
  const started = useRef(false);
  /** The recording that is starting was meant to have the screen's sound. */
  const wantsSound = useRef(false);
  /** The camera was asked for during the recording and waits for Chrome's OK. */
  const wantsCamera = useRef(false);
  /** Said on the floating controls, where the toolbar's own note can't be seen. */
  const [warning, setWarning] = useState<string>();
  /** Switches on the floating controls that haven't answered yet. */
  const switching = useRef(new Map<string, (ok: boolean) => void>());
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
      granted.current = { device: e.device, at: Date.now() };
      if (e.device === 'camera' && wantsCamera.current) {
        wantsCamera.current = false;
        post({ type: 'source', source: 'camera', on: true });
      }
    } else if (e.type === 'source-result') {
      switching.current.get(e.source)?.(e.ok);
      switching.current.delete(e.source);
    } else if (e.type === 'preview-failed') {
      setPicture('failed');
    } else if (e.type === 'level') {
      level.current = e.level;
    } else if (e.type === 'setup') {
      setSetup(e.setup);
      const recent = granted.current;
      if (!recent || Date.now() - recent.at > ONE_TIME_WITHIN_MS) {
        // Nothing to follow up.
      } else if (e.setup.allowed[recent.device]) {
        setError(null);
      } else {
        granted.current = null;
        const name = recent.device === 'mic' ? 'microphone' : 'camera';
        post({ type: 'prefs', set: { [recent.device]: false } });
        if (session) setWarning(`“Allow this time” ended, so the ${name} stays off.`);
        setError(
          `“Allow this time” ended when that window closed, so the ${name} is off. To use it, click its button and choose “Allow while visiting the site”.`,
        );
      }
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
  // On means chosen and allowed. Record takes what is on, and nothing else.
  const micOn = !!prefs?.mic && !!setup?.allowed.mic;
  const cameraOn = !!prefs?.camera && !!setup?.allowed.camera;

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
    setError(null);
    // Shown at once; the extension's answer confirms it.
    setSetup((s) => s && { ...s, prefs: { ...s.prefs, ...set } });
    post({ type: 'prefs', set });
  };

  /** The microphone and camera buttons. Not yet allowed: ask, and it turns on if Chrome says yes. */
  const toggle = (device: 'mic' | 'camera') => {
    const on = device === 'mic' ? micOn : cameraOn;
    if (on) choose({ [device]: false });
    else if (setup?.allowed[device]) choose({ [device]: true });
    else {
      setError(null);
      post({ type: 'allow', device });
    }
  };

  const record = async () => {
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
      mount.current = dress(win);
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
    wantsSound.current = prefs?.systemAudio ?? true;
    wantsCamera.current = false;
    setWarning(undefined);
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
            onSource={(source, on) => {
              // The camera was asked for here, and Chrome hasn't allowed it yet: ask now.
              if (source === 'camera' && on && !setup?.allowed.camera) {
                wantsCamera.current = true;
                setWarning(undefined);
                post({ type: 'allow', device: 'camera' });
                return;
              }
              return new Promise<boolean>((resolve) => {
                switching.current.set(source, resolve);
                post({ type: 'source', source, on });
              });
            }}
            warning={
              warning ??
              (wantsSound.current && r === 'recording' && state?.sources?.system === null
                ? NO_SOUND_WARNING
                : undefined)
            }
            growsDown={growsDown}
            onOpenChange={(open) => {
              const plan = planResize(pip, open, HEIGHTS, down.current);
              down.current = plan.down;
              setGrowsDown(plan.down);
              post({ type: 'resize', ...plan });
            }}
            className="h-screen"
          />,
          mount.current!,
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
              checked: micOn && m.id === chosen?.id,
              onSelect: () => choose({ mic: true, micDeviceId: m.id }),
            }))),
        {
          key: 'none',
          label: 'No microphone',
          checked: !micOn,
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
      {error && !menu && (
        <p className="note" role="alert">
          {error}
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
            onClick={() => toggle('mic')}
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
          onClick={() => toggle('camera')}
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
