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
import { MarkerIcon, PauseIcon, PlayIcon, StopIcon, TrashIcon } from './icons';

/** The size of the floating window that holds the widget. */
export const RECORDER_FLOAT_SIZE = { width: 264, height: 56 };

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
   * For a window that is 240px closed and widens to the left when open: everything from stop to
   * pause keeps its size, so it stays put on screen.
   */
  widens?: boolean;
  /** More buttons for the open widget, at its far end. */
  extra?: ReactNode;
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
      className={cx(
        '@container flex h-6 items-center justify-end gap-0.5 overflow-hidden',
        className,
      )}
    >
      {levels.map((level, i) => {
        const height = moving ? 2 + Math.round(level * 20) : 2;
        return (
          <span
            key={i}
            // Squeezed to a sliver (an open widget in a fixed window), it shows nothing.
            className={cx(
              'w-0.5 shrink-0 rounded-full @max-[24px]:invisible',
              height > 3 ? 'bg-ink' : 'bg-line',
            )}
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

const round = cx(
  'grid h-8 w-8 shrink-0 place-items-center rounded-full enabled:hover:bg-ink/20 disabled:opacity-40',
  lift,
);

/**
 * The small recording controls, the same on the website and in the extension. Closed, it shows
 * stop, the timer, a sound indicator and pause. Pointing at it (or tabbing into it) opens it to the left with marker
 * and discard. Open, it holds on to its right edge, so discard never lands under a pointer that
 * was on stop or pause. Discard asks once more
 * on the button itself, because a floating window can't show a confirm dialog.
 */
export function RecorderWidget(p: RecorderWidgetProps) {
  const [hovered, setHovered] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** Without a pointer that can hover, there is no way to open it: it stays open. */
  const [touch, setTouch] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const closing = useRef<{ win: Window; timer: number } | null>(null);
  const open = hovered || keyboard || confirming || touch;
  const live = p.state === 'recording' || p.state === 'paused';
  const paused = p.state === 'paused';

  useEffect(() => {
    const win = root.current?.ownerDocument.defaultView;
    setTouch(!!win?.matchMedia('(hover: none)').matches);
  }, []);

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
        'on-black flex min-h-14 items-center bg-surface px-2.5 text-ink',
        open ? 'justify-end' : 'justify-center',
        p.className,
      )}
    >
      {/* Closed, these are out of sight but can still be reached by keyboard. */}
      <div className={open ? 'mr-3.5 flex shrink-0 items-center gap-0.5' : 'sr-only'}>
        {p.extra && (
          <>
            {p.extra}
            <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          </>
        )}
        {confirming ? (
          // As wide as the two buttons it replaces, so nothing moves.
          <button
            type="button"
            data-no-pin
            autoFocus={keyboard}
            onClick={() => {
              setConfirming(false);
              p.onDiscard();
            }}
            className={cx(
              'h-8 w-[66px] whitespace-nowrap rounded-full text-xs font-semibold text-danger enabled:hover:bg-ink/20',
              lift,
            )}
          >
            Discard?
          </button>
        ) : (
          <>
            <button
              type="button"
              aria-label="Discard"
              title="Discard"
              disabled={!live}
              data-no-pin
              onClick={() => setConfirming(true)}
              className={cx(round, 'text-muted enabled:hover:text-ink')}
            >
              <TrashIcon width={16} height={16} />
            </button>
            <button
              type="button"
              aria-label="Add marker"
              title="Add marker"
              disabled={!live}
              onClick={p.onMarker}
              className={round}
            >
              <MarkerIcon width={16} height={16} />
            </button>
          </>
        )}
      </div>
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
        className={cx('ml-1 mr-1.5 w-[66px]', p.widens ? 'shrink-0' : 'min-w-0 grow')}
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
  );
}
