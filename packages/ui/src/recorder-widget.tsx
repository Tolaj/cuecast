'use client';

import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { cx } from './components';
import {
  CameraIcon,
  CameraOffIcon,
  MarkerIcon,
  MicIcon,
  MicOffIcon,
  PauseIcon,
  PlayIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  StopIcon,
  TrashIcon,
} from './icons';

/** The widget's size: closed it is one row, open it has a second one. */
export const RECORDER_SIZE = { width: 240, height: 56, openHeight: 104 };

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
   * recording. Shared sound can still be added (the browser asks again); the others can't. Their
   * switches are left out when this isn't given.
   */
  sources?: Record<RecorderSource, boolean | null>;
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
  /** Told when the widget opens (pointed at, or used by keyboard) and closes. */
  onOpenChange?: (open: boolean) => void;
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
    unavailable: 'The camera was off at the start. Turn it on before the next recording.',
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
  const open = p.alwaysOpen || hovered || keyboard || confirming || touch || !!notice;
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
  useEffect(() => notify.current?.(open), [open]);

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
