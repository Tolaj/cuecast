import {
  BOTTOM_LEFT,
  COVER,
  FRAME_RATES,
  RESOLUTIONS,
  bubblePosition,
  bubbleRect,
  captureStage,
  formatDuration,
  resolutionLabel,
  type BubblePosition,
} from '@cuecast/core';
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
import { receiveCamera } from '../shared/camera-feed';
import { E2E, TOOLBAR_PORT } from '../shared/config';
import { planResize } from '../shared/float-size';
// Types only: the schemas would add the validation library to every page.
import type { ExtState, RecPrefs, Setup, ToolbarEvent, ToolbarRequest } from '../shared/messages';
import { dress, pipApi } from './float';
import { CameraPreview, drawFrame } from './CameraPreview';
import { LiveCamera } from './LiveCamera';
import { Menu, type MenuGroup } from './Menu';

const KEEP_AWAKE_MS = 20_000;
/** How often to check that Chrome still allows what is switched on. */
const ASK_AGAIN_MS = 2_000;
/** A permission that goes this soon after being given was "Allow this time". */
const ONE_TIME_WITHIN_MS = 30_000;
/** How often the preview says it is still being watched. */
const STILL_WATCHING_MS = 10_000;
/** How long after a drag the extension's own idea of the camera's place is ignored. */
const SETTLES_MS = 600;
/** How often to check where the browser window is, which moves without saying so. */
const LOOK_AGAIN_MS = 500;
/** How often to ask again for pictures of you and of the screen while they are shown. */
const PICTURES_AGAIN_MS = 2_000;
/** How long the live video has to start before still pictures are asked for instead. */
const VIDEO_WAIT_MS = 1_500;
/** A narrow page: before recording, the circle stays above the toolbar. */
const NARROW_PX = 1000;
const TOOLBAR_ROOM_PX = 72;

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
  const face = useRef<HTMLCanvasElement>(null);
  /** The camera as live video, and whether it is showing yet. */
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [flowing, setFlowing] = useState(false);
  const answers = useRef(new Map<string, (sdp: string | null) => void>());
  /** The recorded screen, behind your face in the floating controls. */
  const screen = useRef<HTMLCanvasElement>(null);
  /** Where the camera is, on the page, in the floating controls and in the recording. */
  const [position, setPosition] = useState<BubblePosition>(BOTTOM_LEFT);
  const movedAt = useRef(0);
  /** Another tab or another app is in front, so the page you started from isn't. */
  const [hidden, setHidden] = useState(false);
  const [focused, setFocused] = useState(true);
  const awayAsSeen = useRef(false);
  /** The floating window has the keyboard: it was just clicked or dragged. */
  const floatFocused = useRef(false);
  /** The floating controls are open, and whether because they are pointed at. */
  const [open, setOpen] = useState(false);
  const [pointed, setPointed] = useState(false);
  const [zoom, setZoom] = useState(1);
  /** Counts the looks at the window, so the page's circle follows it. */
  const [, setLook] = useState(0);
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
  const settle = (to: BubblePosition | undefined) => {
    if (to && Date.now() - movedAt.current > SETTLES_MS) setPosition(to);
  };
  onEvent.current = (e) => {
    if (e.type === 'frame') {
      const canvases = [preview.current, face.current];
      if (canvases.some(Boolean)) void drawFrame(canvases, e.data).then(() => setPicture('live'));
    } else if (e.type === 'feed-answer') {
      answers.current.get(e.id)?.(e.answer);
      answers.current.delete(e.id);
    } else if (e.type === 'focus') {
      setFocused(e.value);
    } else if (e.type === 'screen') {
      if (screen.current) void drawFrame([screen.current], e.data);
    } else if (e.type === 'zoom') {
      setZoom(e.value);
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
      // While recording, the recorder says where the camera is.
      if (!session) settle(e.setup.prefs.cameraPosition);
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
      // Before the first frame it still says where the last preview was.
      if (e.state.picture) settle(e.state.cameraPosition);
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

  useEffect(() => {
    const seen = () => setHidden(document.visibilityState === 'hidden');
    const back = () => setFocused(true);
    const away = () => setFocused(false);
    const returned = () => {
      floatFocused.current = false;
      back();
    };
    seen();
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('focus', back);
    // Tests can't switch tabs or apps in a headless browser.
    if (E2E) {
      window.addEventListener('cuecast-e2e-away', away);
      window.addEventListener('cuecast-e2e-back', returned);
    }
    return () => {
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('focus', back);
      window.removeEventListener('cuecast-e2e-away', away);
      window.removeEventListener('cuecast-e2e-back', returned);
    };
  }, []);

  useEffect(() => {
    const look = () => setLook((n) => n + 1);
    window.addEventListener('resize', look);
    const t = session ? setInterval(look, LOOK_AGAIN_MS) : null;
    return () => {
      window.removeEventListener('resize', look);
      if (t) clearInterval(t);
    };
  }, [session]);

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

  // Before recording, a camera is opened just to show you.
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

  // Where the camera shows. On the page, exactly where the recording draws it, since the page
  // may be what is recorded. In the floating controls while the page can't show you.
  const recorded = session && (state?.recording === 'recording' || state?.recording === 'paused');
  const showBubble = session ? (recorded ? state?.sources?.camera === true : cameraOn) : previewing;
  const video = recorded ? state?.picture : null;
  /** The page's height the circle had before recording, clear of the toolbar. */
  const beforeHeight =
    window.innerWidth <= NARROW_PX ? window.innerHeight - TOOLBAR_ROOM_PX : window.innerHeight;
  /** The circle's square on a stage, in the page's pixels. */
  const on = (stage: { left: number; top: number; width: number; height: number }) => {
    // Before recording it has the usual size and a place on the page.
    const at = video ? position : { x: position.x, y: position.y };
    const circle = bubbleRect(stage.width, stage.height, at);
    // On a recorded page the video's circle is a touch larger than this one, which hides under it.
    const size = video ? circle.size / COVER : circle.size;
    const inset = (circle.size - size) / 2;
    return { left: stage.left + circle.x + inset, top: stage.top + circle.y + inset, size, inset };
  };
  const stage = video
    ? captureStage(video.surface, video, window, zoom)
    : { left: 0, top: 0, width: window.innerWidth, height: beforeHeight };
  const box = on(stage);
  // Not while the floating window is pointed at or has just been clicked, which says nothing
  // about where you are.
  if (!pointed && (hidden || !floatFocused.current)) awayAsSeen.current = hidden || !focused;
  // Away from the page you started from (which shows you itself), the floating controls can
  // show the recording in small, to move your camera in, when pointed at.
  const frameOffered = recorded && showBubble && awayAsSeen.current;
  const showFrame = pointed && frameOffered;

  const move = (to: BubblePosition) => {
    movedAt.current = Date.now();
    // Dragging says where, never how large.
    const next = { ...(video ? position : {}), x: to.x, y: to.y };
    setPosition(next);
    post({ type: 'camera-position', position: next });
    if (!video) return;
    // Remembered for next time as a place on the page.
    const there = bubbleRect(stage.width, stage.height, next);
    const onPage = bubblePosition(
      window.innerWidth,
      beforeHeight,
      stage.left + there.x,
      stage.top + there.y,
    );
    post({ type: 'prefs', set: { cameraPosition: onPage } });
  };
  const travel = () => {
    const at = video ? position : { x: position.x, y: position.y };
    const first = bubbleRect(stage.width, stage.height, { ...at, x: 0, y: 0 });
    const last = bubbleRect(stage.width, stage.height, { ...at, x: 1, y: 1 });
    return {
      left: stage.left + first.x + box.inset,
      top: stage.top + first.y + box.inset,
      width: last.x - first.x,
      height: last.y - first.y,
      keep: {
        left: 0,
        top: 0,
        right: window.innerWidth - box.size,
        bottom: window.innerHeight - box.size,
      },
    };
  };

  // The floating window is as tall as what it shows.
  useEffect(() => {
    if (!pip) return;
    const smallest = RECORDER_SIZE.height;
    const height =
      (open ? RECORDER_SIZE.openHeight : smallest) + (showFrame ? RECORDER_SIZE.cameraHeight : 0);
    const plan = planResize(pip, height, smallest, down.current);
    down.current = plan.down;
    setGrowsDown(plan.down);
    post({ type: 'resize', ...plan });
  }, [pip, open, showFrame, post]);

  // Pictures come only while they are looked at: of you, on a page in sight or in the floating
  // window's frame; of the screen, in the frame.
  const watching = showBubble && (!hidden || showFrame);
  // You, live: connected only while shown, so nothing is sent to nobody.
  useEffect(() => {
    if (!watching) return;
    const stop = receiveCamera(
      {
        offer: (id, offer) =>
          new Promise((resolve) => {
            answers.current.set(id, resolve);
            post({ type: 'feed', id, offer });
          }),
        stop: (id) => {
          answers.current.delete(id);
          // Not if the toolbar is closing: that would reconnect it.
          if (port.current) post({ type: 'feed-stop', id });
        },
      },
      (next) => {
        setStream(next);
        if (!next) setFlowing(false);
      },
    );
    return () => {
      stop();
      setStream(null);
      setFlowing(false);
    };
  }, [watching, post]);
  const playing = useCallback(() => {
    setFlowing(true);
    setPicture('live');
  }, []);
  // Still pictures where the video doesn't connect, and of the screen while it is looked at.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    if (!watching || flowing) return;
    const t = setTimeout(() => setWaited(true), VIDEO_WAIT_MS);
    return () => clearTimeout(t);
  }, [watching, flowing]);
  const stills = watching && !flowing && waited;
  useEffect(() => {
    if (!stills && !showFrame) return;
    const ask = () => {
      if (stills) post({ type: 'face' });
      if (showFrame) post({ type: 'screen' });
    };
    ask();
    // The floating window's clock where it shows them: the page behind it may be hidden.
    const clock = showFrame && pip ? pip : window;
    const t = clock.setInterval(ask, PICTURES_AGAIN_MS);
    return () => clock.clearInterval(t);
  }, [stills, showFrame, pip, post]);

  const bubble = showBubble && (
    <CameraPreview
      ref={preview}
      stream={stream}
      flowing={flowing}
      onPlaying={playing}
      picture={picture}
      box={box}
      position={position}
      travel={travel}
      onMove={move}
    />
  );

  const record = async () => {
    // Where you see yourself now is where the video starts with you.
    const spot = {
      circle: { left: box.left, top: box.top, size: box.size },
      view: {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        outerWidth: window.outerWidth,
        outerHeight: window.outerHeight,
        screenX: window.screenX,
        screenY: window.screenY,
        screen: {
          width: window.screen.width,
          height: window.screen.height,
          availLeft: (window.screen as Screen & { availLeft?: number }).availLeft ?? 0,
        },
      },
    };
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
          // The title bar's "back to tab" button would only get in the way.
          disallowReturnToOpener: true,
        })
        .catch(() => null)) ?? null;
    if (win) {
      mount.current = dress(win);
      win.addEventListener('focus', () => (floatFocused.current = true));
      win.addEventListener('blur', () => (floatFocused.current = false));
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
    floatFocused.current = false;
    setFocused(true);
    setOpen(false);
    setPointed(false);
    setWarning(undefined);
    post({ type: 'record', floating: !!win, spot });
  };

  const control = (action: 'pause' | 'resume' | 'marker' | 'stop' | 'discard') => () =>
    post({ type: 'control', action });

  if (session) {
    const r = state?.recording;
    const float = pip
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
            camera={
              frameOffered && video
                ? {
                    aspect: video.width / video.height,
                    position,
                    size: position.size,
                    onMove: move,
                    // The still pictures stay underneath until the live video plays.
                    picture: (
                      <div className="relative">
                        <canvas ref={face} width={480} height={480} className="h-full w-full" />
                        {stream && (
                          <LiveCamera
                            stream={stream}
                            onPlaying={playing}
                            className={
                              flowing
                                ? 'absolute inset-0 h-full w-full -scale-x-100 object-cover'
                                : 'absolute inset-0 h-full w-full opacity-0'
                            }
                          />
                        )}
                      </div>
                    ),
                    screen: <canvas ref={screen} width={448} height={280} />,
                  }
                : undefined
            }
            growsDown={growsDown}
            onOpenChange={(nowOpen, nowPointed) => {
              setOpen(nowOpen);
              setPointed(nowPointed);
            }}
            className="h-screen"
          />,
          mount.current!,
        )
      : null;
    return (
      <>
        {bubble}
        {float}
      </>
    );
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
      {bubble}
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
