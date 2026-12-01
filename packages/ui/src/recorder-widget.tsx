'use client';

import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { cx } from './components';
import {
  CameraIcon,
  CameraOffIcon,
  HandIcon,
  MarkerIcon,
  MicIcon,
  MicOffIcon,
  MoveIcon,
  PauseIcon,
  PlayIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  StopIcon,
  TrashIcon,
} from './icons';

/**
 * The widget's size: closed it is one row, open it has a second one. The camera's frame adds
 * `cameraHeight` to either.
 */
export const RECORDER_SIZE = { width: 240, height: 56, openHeight: 104, cameraHeight: 148 };

/** The camera's frame inside the widget. `smallest` keeps your face large enough to take hold of. */
const FRAME = { width: 224, height: 140, smallest: 28 };
/** The recording's circle, as shares: of the picture's shorter side, and its edge margin. */
const CIRCLE = { size: 0.24, edge: 0.125 };

/** Where the camera's circle is: a share of the room it has to move in, on both axes. */
export interface CirclePosition {
  x: number;
  y: number;
}

/** Where the dragged circle's top left corner can be, in the pointer's coordinates. */
export interface CircleTravel {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Don't let it be dragged beyond this, though the position could say so. */
  keep?: { left: number; top: number; right: number; bottom: number };
}

const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/**
 * Makes a circle draggable, with the pointer or the arrow keys. Spread the handlers on it.
 * `dragging` is true while it is held.
 */
export function useCircleDrag(
  travel: () => CircleTravel,
  position: CirclePosition,
  onMove: (position: CirclePosition) => void,
) {
  const grab = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const drop = () => {
    grab.current = null;
    setDragging(false);
  };
  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const box = e.currentTarget.getBoundingClientRect();
      grab.current = { x: e.clientX - box.left, y: e.clientY - box.top };
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const from = grab.current;
      if (!from) return;
      const t = travel();
      let left = e.clientX - from.x;
      let top = e.clientY - from.y;
      if (t.keep) {
        left = within(left, t.keep.left, t.keep.right);
        top = within(top, t.keep.top, t.keep.bottom);
      }
      onMove({
        x: t.width > 0 ? within((left - t.left) / t.width, 0, 1) : 0,
        y: t.height > 0 ? within((top - t.top) / t.height, 0, 1) : 0,
      });
    },
    onPointerUp: drop,
    onPointerCancel: drop,
    onLostPointerCapture: drop,
    onKeyDown: (e: KeyboardEvent) => {
      const step = e.shiftKey ? 0.25 : 0.05;
      const by = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }[e.key];
      if (!by) return;
      e.preventDefault();
      onMove({
        x: within(position.x + by[0]!, 0, 1),
        y: within(position.y + by[1]!, 0, 1),
      });
    },
  };
  return { handlers, dragging };
}

export interface RecorderCamera {
  /** The recorded picture's width divided by its height. */
  aspect: number;
  position: CirclePosition;
  /** The circle's diameter as a share of the picture's shorter side. The usual one if not given. */
  size?: number | undefined;
  onMove: (position: CirclePosition) => void;
  /** The live camera, a canvas or a video that fills the circle. */
  picture: ReactNode;
  /** What is being recorded, filling the frame behind your face. */
  screen?: ReactNode;
}

/** Says a circle can be dragged: put it inside the circle's own box. */
export function MoveBadge() {
  return (
    <span
      data-move-badge
      aria-hidden="true"
      className="pointer-events-none absolute -bottom-1.5 -right-1.5 grid h-[18px] w-[18px] place-items-center rounded-full bg-ink text-bg shadow-md"
    >
      <MoveIcon width={12} height={12} />
    </span>
  );
}

/** Dims a picture and says to drag your camera, in the half your face isn't in. */
export function DragHint({ position, short }: { position: CirclePosition; short?: boolean }) {
  return (
    <>
      <div
        className="pointer-events-none absolute inset-0 rounded-[inherit] bg-black/40"
        aria-hidden="true"
      />
      <p
        data-drag-hint
        className="on-black pointer-events-none absolute left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-bg px-2.5 py-1 text-[11px] font-medium text-ink"
        style={{ top: position.y > 0.5 ? '35%' : '65%' }}
      >
        <HandIcon width={13} height={13} />
        {short ? 'Drag' : 'Drag your camera'}
      </p>
    </>
  );
}

/** The recording in small, with your face where it is drawn, to drag somewhere else. */
function CameraFrame({
  aspect,
  position,
  size = CIRCLE.size,
  onMove,
  picture,
  screen,
  hint,
  onDrag,
}: RecorderCamera & {
  /** Say that the circle can be dragged, over a dimmed picture. */
  hint: boolean;
  onDrag: (dragging: boolean) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const shape = aspect > 0 ? aspect : 16 / 10;
  const width = Math.round(Math.min(FRAME.width, FRAME.height * shape));
  const height = Math.round(width / shape);
  const face = Math.max(FRAME.smallest, Math.round(Math.min(width, height) * size));
  const margin = Math.round(face * CIRCLE.edge);
  const room = { x: width - face - 2 * margin, y: height - face - 2 * margin };
  const { handlers, dragging } = useCircleDrag(
    () => {
      const box = frame.current!.getBoundingClientRect();
      return { left: box.left + margin, top: box.top + margin, width: room.x, height: room.y };
    },
    position,
    onMove,
  );
  const report = useRef(onDrag);
  report.current = onDrag;
  useEffect(() => report.current(dragging), [dragging]);
  useEffect(() => () => report.current(false), []);
  const teaching = hint && !dragging;
  return (
    <div data-camera-frame className="flex h-[148px] shrink-0 items-center justify-center">
      <div ref={frame} className="relative rounded-lg bg-raised" style={{ width, height }}>
        <div className="absolute inset-0 overflow-hidden rounded-lg *:block *:h-full *:w-full">
          {screen}
        </div>
        {teaching && <DragHint position={position} short={width < 150} />}
        <button
          type="button"
          aria-label="Move your camera"
          title="Drag to move your camera"
          data-no-pin
          {...handlers}
          className={cx(
            'absolute touch-none rounded-full',
            dragging ? 'cursor-grabbing' : 'cursor-grab',
          )}
          style={{
            width: face,
            height: face,
            left: margin + position.x * room.x,
            top: margin + position.y * room.y,
          }}
        >
          <span
            className={cx(
              'block h-full w-full overflow-hidden rounded-full border-2 border-ink bg-bg shadow-lg',
              '*:pointer-events-none *:block *:h-full *:w-full *:object-cover',
              dragging && 'ring-4 ring-ink/25',
            )}
          >
            {picture}
          </span>
          {/* Stays after the words have gone: this circle moves. */}
          <MoveBadge />
        </button>
      </div>
    </div>
  );
}

export type RecorderSource = 'mic' | 'camera' | 'system';

/** How long a reason stays in place of the second row. A warning stays longer. */
const NOTICE_MS = 4_000;
const WARNING_MS = 9_000;

/** For a recording that was meant to have the screen's sound and didn't get it. */
export const NO_SOUND_WARNING = 'No screen sound is being recorded. Press the speaker to add it.';

/** How long the widget stays open after the pointer leaves, so a slip doesn't close it. */
const CLOSE_AFTER_MS = 500;

export interface RecorderWidgetProps {
  /** `starting`: the share picker is open. `saving`: stopped, the file is being written. */
  state: 'starting' | 'recording' | 'paused' | 'saving';
  /** Already formatted, e.g. "0:24". */
  time: string;
  /** How loud the recorded sound is right now, 0 to 1, or null for none. Asked ten times a second. */
  getLevel?: () => number | null;
  onPause: () => void;
  onResume: () => void;
  onMarker: () => void;
  onDiscard: () => void;
  onStop: () => void;
  /**
   * The microphone, camera and shared sound: true is on, false is off, null isn't part of this
   * recording. Shared sound can still be added (the browser asks again). Their switches are left
   * out when this isn't given.
   */
  sources?: Record<RecorderSource, boolean | null>;
  /**
   * Your camera, in a frame above the rows, to move it. Shown while the widget is pointed at or
   * used by keyboard (always, with `alwaysOpen`).
   */
  camera?: RecorderCamera | undefined;
  /** Something wrong with this recording, shown once as soon as it is known. */
  warning?: string | undefined;
  /** Resolving to false says it couldn't be switched, and the widget says so. */
  onSource?: (source: RecorderSource, on: boolean) => void | Promise<boolean>;
  /** More buttons for the open widget, before the switches. */
  extra?: ReactNode;
  /** Show the second row all the time, for a window that can't change its size. */
  alwaysOpen?: boolean;
  /** Put the second row under the first: for a window with no room to grow upwards. */
  growsDown?: boolean;
  /**
   * Told when the widget opens (pointed at, used by keyboard, or saying something) and closes.
   * `pointed` is true only for the first two, which is when the camera's frame shows.
   */
  onOpenChange?: (open: boolean, pointed: boolean) => void;
  className?: string;
}

/** Enough bars to fill the widest the widget gets; the oldest are cut off on the left. */
const BARS = 60;

/** The last few seconds of sound, newest on the right. Silence is a row of dots. */
function SoundWave({
  getLevel,
  moving,
  className,
}: {
  getLevel: RecorderWidgetProps['getLevel'];
  moving: boolean;
  className: string;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const [levels, setLevels] = useState(() => Array<number>(BARS).fill(0));
  const read = useRef(getLevel);
  read.current = getLevel;

  useEffect(() => {
    // The widget's own window's clock: the page behind a floating window may be hidden.
    const win = box.current?.ownerDocument.defaultView;
    if (!win || !moving) return;
    const t = win.setInterval(() => setLevels((l) => [...l.slice(1), read.current?.() ?? 0]), 100);
    return () => win.clearInterval(t);
  }, [moving]);

  return (
    <span
      ref={box}
      data-wave
      aria-hidden="true"
      className={cx('flex h-6 items-center justify-end gap-0.5 overflow-hidden', className)}
    >
      {levels.map((level, i) => {
        const height = moving ? 2 + Math.round(level * 20) : 2;
        return (
          <span
            key={i}
            className={cx('w-0.5 shrink-0 rounded-full', height > 3 ? 'bg-ink' : 'bg-line')}
            style={{ height }}
          />
        );
      })}
    </span>
  );
}

/**
 * What the pointer is on lights up and grows. macOS keeps the arrow over a floating window that
 * isn't focused, so the hand cursor can't be relied on to say what a click will hit.
 */
const lift = 'transition duration-100 enabled:hover:scale-110';

const SOURCE_BUTTONS = [
  {
    source: 'mic',
    name: 'Microphone',
    on: MicIcon,
    off: MicOffIcon,
    unavailable: 'This recording can’t have a microphone.',
    failed: 'Chrome hasn’t allowed the microphone. Allow it before the next recording.',
  },
  {
    source: 'camera',
    name: 'Camera',
    on: CameraIcon,
    off: CameraOffIcon,
    unavailable: 'This browser can’t add a camera to recordings.',
    failed: 'The camera didn’t start. Check that it is allowed and not in use.',
  },
  {
    source: 'system',
    name: 'Tab and system sound',
    on: SpeakerIcon,
    off: SpeakerOffIcon,
    unavailable: null,
    failed: 'No sound was added. Turn on the audio switch in Chrome’s share box.',
  },
] as const;

const round = cx(
  'grid h-8 w-8 shrink-0 place-items-center rounded-full enabled:hover:bg-ink/20 disabled:opacity-40',
  lift,
);

/**
 * The small recording controls, the same on the website and in the extension. Closed, it is one
 * row: stop, the timer, a sound indicator and pause. Pointing at it (or tabbing into it) opens a
 * second row with the microphone, camera and sound switches, marker and discard. The first row
 * never moves. Discard asks once more on the button itself, because a floating window can't show
 * a confirm dialog.
 */
export function RecorderWidget(p: RecorderWidgetProps) {
  const [hovered, setHovered] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** Without a pointer that can hover, there is no way to open it: it stays open. */
  const [touch, setTouch] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const closing = useRef<{ win: Window; timer: number } | null>(null);
  /** Why a switch did nothing, shown where the switches are. A floating window has no tooltips. */
  const [notice, setNotice] = useState<string | null>(null);
  /** The camera is being dragged: the widget stays as it is even outside the window. */
  const [dragging, setDragging] = useState(false);
  const pointed = hovered || keyboard || touch || dragging;
  /** Your camera has been moved in this recording: no need to say how any more. */
  const [moved, setMoved] = useState(false);
  const open = p.alwaysOpen || pointed || confirming || !!notice;
  const warning = useRef(p.warning);
  warning.current = p.warning;
  const live = p.state === 'recording' || p.state === 'paused';
  const paused = p.state === 'paused';
  /** With the extra buttons of a page, the second row's buttons make room. */
  const small = p.extra ? 'w-7' : undefined;

  useEffect(() => {
    const win = root.current?.ownerDocument.defaultView;
    setTouch(!!win?.matchMedia('(hover: none)').matches);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const win = root.current?.ownerDocument.defaultView;
    const stays = notice === warning.current ? WARNING_MS : NOTICE_MS;
    const t = win?.setTimeout(() => setNotice(null), stays);
    return () => win?.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (p.warning) setNotice(p.warning);
  }, [p.warning]);

  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(t);
  }, [confirming]);

  const notify = useRef(p.onOpenChange);
  notify.current = p.onOpenChange;
  useEffect(() => notify.current?.(open, pointed), [open, pointed]);

  const cancelClose = () => {
    closing.current?.win.clearTimeout(closing.current.timer);
    closing.current = null;
  };
  useEffect(() => cancelClose, []);

  const enter = () => {
    cancelClose();
    setHovered(true);
  };
  const leave = (e: PointerEvent) => {
    cancelClose();
    // The timer of the window the widget is in: the page that opened a floating window may be
    // hidden, and Chrome slows the timers of hidden pages.
    const win = e.currentTarget.ownerDocument.defaultView;
    if (!win) return setHovered(false);
    closing.current = { win, timer: win.setTimeout(() => setHovered(false), CLOSE_AFTER_MS) };
  };
  const focus = (e: FocusEvent) => {
    if (e.target.matches(':focus-visible')) setKeyboard(true);
  };
  const blur = (e: FocusEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setKeyboard(false);
  };

  return (
    <div
      ref={root}
      role="region"
      aria-label="Recording controls"
      data-open={open}
      onPointerEnter={enter}
      onPointerLeave={leave}
      onFocus={focus}
      onBlur={blur}
      className={cx(
        'on-black flex w-full flex-col justify-end overflow-hidden bg-surface text-ink',
        // The first row stays against the edge the window grows away from.
        p.growsDown && 'flex-col-reverse',
        p.className,
      )}
    >
      {/* Farthest from the first row, so the switches stay put when it comes and goes. */}
      {p.camera && (pointed || p.alwaysOpen) && (
        <CameraFrame
          {...p.camera}
          hint={!moved}
          onDrag={setDragging}
          onMove={(to) => {
            setMoved(true);
            p.camera?.onMove(to);
          }}
        />
      )}
      {/* Closed, these are out of sight but can still be reached by keyboard. */}
      <div
        className={
          open
            ? cx(
                'flex h-12 shrink-0 items-center justify-center border-line',
                p.growsDown ? 'border-t' : 'border-b',
                p.extra ? 'gap-0.5' : 'gap-2',
              )
            : 'sr-only'
        }
      >
        {/* Always there, so screen readers hear what appears in it. */}
        <p
          role="status"
          onClick={() => setNotice(null)}
          className={notice ? 'px-3 text-center text-[11px] font-medium leading-snug' : 'sr-only'}
        >
          {notice}
        </p>
        <div className={notice ? 'hidden' : 'contents'}>
          {p.extra && (
            <>
              {p.extra}
              <span className="mx-0.5 h-5 w-px bg-line" aria-hidden="true" />
            </>
          )}
          {p.sources && (
            <>
              {SOURCE_BUTTONS.map(({ source, name, on: On, off: Off, unavailable, failed }) => {
                const value = p.sources![source];
                const Icon = value ? On : Off;
                return (
                  <button
                    key={source}
                    type="button"
                    aria-label={name}
                    aria-pressed={!!value}
                    title={
                      value === null
                        ? (unavailable ?? 'Add screen sound')
                        : `${name}: ${value ? 'on' : 'off'}`
                    }
                    // Still clickable when it can't be had, to say why.
                    aria-disabled={(value === null && !!unavailable) || undefined}
                    disabled={!live}
                    data-no-pin
                    onClick={async () => {
                      if (value === null && unavailable) setNotice(unavailable);
                      else if ((await p.onSource?.(source, !value)) === false) setNotice(failed);
                    }}
                    className={cx(
                      round,
                      small,
                      value === false && 'bg-[#5a1d1f] text-danger',
                      value === null && !!unavailable && 'opacity-40',
                    )}
                  >
                    <Icon width={16} height={16} />
                  </button>
                );
              })}
              <span className="mx-0.5 h-5 w-px bg-line" aria-hidden="true" />
            </>
          )}
          <button
            type="button"
            aria-label="Add marker"
            title="Add marker"
            disabled={!live}
            onClick={p.onMarker}
            className={cx(round, small)}
          >
            <MarkerIcon width={16} height={16} />
          </button>
          {confirming ? (
            <button
              type="button"
              data-no-pin
              autoFocus={keyboard}
              onClick={() => {
                setConfirming(false);
                p.onDiscard();
              }}
              className={cx(
                'h-8 shrink-0 whitespace-nowrap rounded-full px-1 text-[11px] font-semibold text-danger enabled:hover:bg-ink/20',
                lift,
              )}
            >
              Discard?
            </button>
          ) : (
            <button
              type="button"
              aria-label="Discard"
              title="Discard"
              disabled={!live}
              data-no-pin
              onClick={() => setConfirming(true)}
              className={cx(round, small, 'text-muted enabled:hover:text-ink')}
            >
              <TrashIcon width={16} height={16} />
            </button>
          )}
        </div>
      </div>
      <div className="flex h-14 shrink-0 items-center px-2.5">
        <button
          type="button"
          aria-label="Stop and save"
          title="Stop and save"
          disabled={!live}
          data-no-pin
          onClick={p.onStop}
          className={cx(
            'grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-[#e5383b] text-white disabled:opacity-40',
            'enabled:hover:bg-[#f4585b] enabled:hover:ring-2 enabled:hover:ring-ink',
            lift,
          )}
        >
          <StopIcon width={14} height={14} />
        </button>
        <span
          className={cx(
            'ml-3.5 h-2 w-2 shrink-0 rounded-full',
            p.state === 'recording'
              ? 'animate-rec-pulse bg-[#ff4d4f] shadow-[0_0_0_3px_rgb(255_77_79/0.18)]'
              : 'bg-faint',
          )}
          aria-hidden="true"
        />
        <span className="sr-only">
          {p.state === 'starting'
            ? 'Choose what to share'
            : p.state === 'saving'
              ? 'Saving'
              : paused
                ? 'Paused'
                : 'Recording'}
        </span>
        {/* A fixed width, so pause doesn't move as the time grows. Past an hour the digits shrink. */}
        <span
          className={cx(
            'ml-2 w-[46px] shrink-0 whitespace-nowrap',
            !live
              ? 'text-xs text-muted'
              : cx(
                  'font-mono font-medium tabular-nums',
                  p.time.length > 5 ? 'text-[11px]' : 'text-sm',
                ),
          )}
          aria-hidden={live ? undefined : true}
        >
          {p.state === 'starting' ? 'Choose…' : p.state === 'saving' ? 'Saving…' : p.time}
        </span>
        <SoundWave
          getLevel={p.getLevel}
          moving={p.state === 'recording'}
          // A set width, so the bars don't decide how wide the widget is.
          className="ml-1 mr-1.5 w-[66px] min-w-0 grow"
        />
        <button
          type="button"
          aria-label={paused ? 'Resume' : 'Pause'}
          title={paused ? 'Resume' : 'Pause'}
          disabled={!live}
          onClick={paused ? p.onResume : p.onPause}
          className={round}
        >
          {paused ? <PlayIcon width={16} height={16} /> : <PauseIcon width={16} height={16} />}
        </button>
      </div>
    </div>
  );
}
