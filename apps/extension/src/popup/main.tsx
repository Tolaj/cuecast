import { formatBytes, formatDuration } from '@cuecast/core';
import type { Me } from '@cuecast/protocol';
import {
  Button,
  Logo,
  MarkerIcon,
  MicIcon,
  MicOffIcon,
  PauseIcon,
  PlayIcon,
  ScreenIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  StopIcon,
  TabIcon,
  WindowIcon,
  cx,
  Skeleton,
} from '@cuecast/ui';
import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { TEST_LOGIN, WEB_ORIGIN } from '../shared/config';
import { openPermissionWindow } from '../shared/permission-window';
import { call, type ExtState } from '../shared/messages';
import { Pairing } from '../ui/pairing';
import { useAuth, useExtState, useObjectUrl, usePref, useRecordings } from '../ui/hooks';
import '../ui/styles.css';

const AGENT_NAMES: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude-ai': 'Claude Desktop',
};
const agentLabel = (a: string) => AGENT_NAMES[a.toLowerCase()] ?? a;

type Source = 'tab' | 'window' | 'screen';
const SOURCES: { value: Source; label: string; icon: ReactNode }[] = [
  { value: 'tab', label: 'Tab', icon: <TabIcon width={17} height={17} /> },
  { value: 'window', label: 'Window', icon: <WindowIcon width={17} height={17} /> },
  { value: 'screen', label: 'Screen', icon: <ScreenIcon width={17} height={17} /> },
];

/** The website's library is the one library; the extension's own page is the backup without internet. */
function openLibrary() {
  void chrome.tabs.create({ url: `${WEB_ORIGIN}/library` });
  window.close();
}

function openOfflineLibrary() {
  void chrome.tabs.create({ url: chrome.runtime.getURL('library.html') });
  window.close();
}

/** The offscreen recorder can't prompt, so the grant has to exist before recording starts. */
async function micGranted(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return status.state === 'granted';
  } catch {
    return false;
  }
}

function openMicPermission() {
  void openPermissionWindow('mic').finally(() => window.close());
}

function Popup() {
  const state = useExtState();
  const auth = useAuth();
  const [error, setError] = useState<string | null>(null);
  const live = state.recording === 'recording' || state.recording === 'paused';

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const avatar = auth.user ? (
    <button
      type="button"
      onClick={openLibrary}
      title={auth.user.email}
      className="grid h-8 w-8 place-items-center rounded-full bg-ink text-[11px] font-semibold text-bg"
    >
      <span aria-hidden="true">{auth.user.name.slice(0, 1).toUpperCase()}</span>
      <span className="sr-only">Signed in as {auth.user.name}. Open library</span>
    </button>
  ) : null;

  return (
    <div className="app-theme w-[360px] bg-bg p-2 text-ink">
      {live ? (
        <div className="on-black flex flex-col gap-3.5 rounded-[18px] bg-black p-4">
          <header className="flex items-center justify-between">
            <Logo height={20} />
            <span
              className={cx(
                'text-[13px] font-semibold',
                state.recording === 'paused' ? 'text-muted' : 'text-rec',
              )}
            >
              {state.recording === 'paused' ? 'Paused' : 'Recording'}
            </span>
          </header>
          <Live state={state} run={run} />
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <header className="flex items-center justify-between px-1 pt-1">
            <Logo height={20} />
            {avatar}
          </header>
          <Ready run={run} />
          {error && (
            <p role="alert" className="px-1 text-xs text-danger">
              {error}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 px-2 pb-1 pt-3.5">
        {live ? (
          <LiveExtras state={state} run={run} />
        ) : (
          <>
            <Pairing state={state} />
            {auth.user === null && <SignIn onSignedIn={auth.setUser} onError={setError} />}
            <Recent />
          </>
        )}
        <footer className="flex items-center justify-between border-t border-line pt-2.5 text-[11px] text-muted">
          <span className={state.bridge === 'connected' ? 'font-semibold text-ok' : undefined}>
            {state.bridge === 'unpaired'
              ? 'No agent paired'
              : state.bridge === 'connected'
                ? 'Agent connected'
                : state.bridge === 'bad-token'
                  ? 'Pair your agent again'
                  : state.bridge === 'connecting'
                    ? 'Agent connecting'
                    : 'Agent offline'}
          </span>
          {live ? (
            <span>Saving to this browser every second.</span>
          ) : state.hostedLinks ? (
            <span>
              Sharing {state.hostedLinks} {state.hostedLinks === 1 ? 'link' : 'links'}
            </span>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

function Ready({ run }: { run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [audio, setAudio] = usePref('audio', true);
  const [mic, setMic] = usePref('mic', false);
  const [micAllowed, setMicAllowed] = useState(false);
  useEffect(() => void micGranted().then(setMicAllowed), []);
  // On means chosen and allowed, as on the toolbar.
  const micOn = mic && micAllowed;
  const toggleMic = async (on: boolean) => {
    // Not yet allowed: ask. It is switched on if Chrome says yes.
    if (on && !(await micGranted())) openMicPermission();
    else setMic(on);
  };
  const [source, setSourceState] = useState<Source>(() => {
    const saved = localStorage.getItem('cuecast:source');
    return SOURCES.find((o) => o.value === saved)?.value ?? 'tab';
  });
  const setSource = (v: Source) => {
    localStorage.setItem('cuecast:source', v);
    setSourceState(v);
  };
  const record = () =>
    run(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await call({
        target: 'background',
        type: 'record',
        source,
        audio,
        mic: micOn,
        ...(tab?.id ? { tabId: tab.id } : {}),
      });
    });
  return (
    <div className="flex flex-col gap-3 rounded-[28px] bg-surface p-4 shadow-[0_0_0_1px_var(--line)]">
      <div aria-hidden="true" className="flex h-12 items-center gap-[3px]">
        {IDLE_WAVE.map((h, i) => (
          <i key={i} style={{ height: h }} className="min-w-[2px] flex-1 rounded-full bg-ink/22" />
        ))}
      </div>
      <div className="flex h-10 items-center gap-3">
        <span className="h-2.5 w-2.5 rounded-full bg-[#E0523F]" aria-hidden="true" />
        <span className="text-[30px] font-light leading-none tracking-[-0.02em] tabular-nums">
          00:00
        </span>
        <p className="ml-auto text-right font-mono text-[9px] uppercase leading-relaxed tracking-[0.14em] text-muted">
          Ready when you are
          <span className="block text-faint">Stays on this device</span>
        </p>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <div role="radiogroup" aria-label="What to record" className="flex items-center gap-1.5">
          {SOURCES.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={source === o.value}
              aria-label={o.label}
              title={o.label}
              onClick={() => setSource(o.value)}
              className={cx(
                'grid h-8 w-8 place-items-center rounded-full',
                source === o.value ? ON : OFF,
              )}
            >
              {o.icon}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          {(
            [
              [
                'Tab and system audio',
                audio,
                () => setAudio(!audio),
                <SpeakerIcon key="a" width={16} height={16} />,
                <SpeakerOffIcon key="b" width={16} height={16} />,
              ],
              [
                'Microphone',
                micOn,
                () => void toggleMic(!micOn),
                <MicIcon key="a" width={16} height={16} />,
                <MicOffIcon key="b" width={16} height={16} />,
              ],
            ] as const
          ).map(([label, on, toggle, onIcon, offIcon]) => (
            <button
              key={label}
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={label}
              title={label}
              onClick={toggle}
              className={cx('grid h-8 w-8 place-items-center rounded-full', on ? ON : OFF)}
            >
              {on ? onIcon : offIcon}
            </button>
          ))}
        </div>
        <span />
      </div>
      <div className="grid grid-cols-3 items-start justify-items-center pt-1">
        <Labeled caption="Marker">
          <span className="grid h-[52px] w-[52px] place-items-center rounded-full bg-raised text-[#B4B5C0]">
            <MarkerIcon width={20} height={20} />
          </span>
        </Labeled>
        <Labeled caption="Record">
          <button
            type="button"
            aria-label="Start recording"
            title="Start recording"
            onClick={() => void record()}
            className="grid h-16 w-16 place-items-center rounded-full bg-[#E0523F] text-white shadow-[0_8px_20px_rgb(224_82_63/0.35)] hover:brightness-110"
          >
            <span className="h-3.5 w-3.5 rounded-full bg-white" aria-hidden="true" />
          </button>
        </Labeled>
        <Labeled caption="Stop">
          <span className="grid h-[52px] w-[52px] place-items-center rounded-full bg-raised text-[#B4B5C0]">
            <StopIcon width={18} height={18} />
          </span>
        </Labeled>
      </div>
    </div>
  );
}

const ON = 'bg-surface text-ink shadow-[inset_0_0_0_1px_#D9D7D0] hover:bg-raised';
const OFF = 'bg-raised text-faint hover:bg-line';
const IDLE_WAVE = [
  10, 22, 34, 18, 40, 26, 12, 30, 44, 20, 8, 28, 36, 14, 24, 6, 3, 9, 18, 38, 26, 44, 40, 34, 24,
  16, 30, 10,
];

/** A button of the card with its name under it. */
function Labeled({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 text-[11px] text-muted">
      <div className="grid h-16 place-items-center">{children}</div>
      <span aria-hidden="true">{caption}</span>
    </div>
  );
}

type Run = (fn: () => Promise<unknown>) => Promise<void>;
const send = (
  run: Run,
  type: 'rec.pause' | 'rec.resume' | 'rec.marker' | 'rec.stop' | 'rec.discard',
) => run(() => call({ target: 'offscreen', type }));

function Live({ state, run }: { state: ExtState; run: Run }) {
  return (
    <>
      {state.agent && (
        <p className="rounded-lg bg-raised px-3 py-2 text-xs text-muted">
          <span className="font-medium text-ink">
            {agentLabel(state.agent)} started this recording.
          </span>{' '}
          You can pause or stop it any time.
        </p>
      )}
      <div className="py-2 text-center font-mono text-[60px] font-medium leading-none tracking-[-0.05em] tabular-nums">
        {formatDuration(state.elapsedMs)}
      </div>
      <Button variant="ink" className="h-12 w-full" onClick={() => void send(run, 'rec.stop')}>
        Stop and save
      </Button>
      <button
        type="button"
        onClick={() => {
          if (window.confirm('Discard this recording? Nothing will be saved.')) {
            void send(run, 'rec.discard');
          }
        }}
        className="-mt-1 self-center rounded text-[13px] text-muted hover:text-ink"
      >
        Discard
      </button>
    </>
  );
}

function LiveExtras({ state, run }: { state: ExtState; run: Run }) {
  const paused = state.recording === 'paused';
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <Button onClick={() => void send(run, paused ? 'rec.resume' : 'rec.pause')}>
          {paused ? <PlayIcon /> : <PauseIcon />}
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button onClick={() => void send(run, 'rec.marker')}>
          <MarkerIcon />
          Add marker
        </Button>
      </div>
      {state.markers.length > 0 && (
        <ol className="space-y-1 text-[13px]" aria-label="Markers" aria-live="polite">
          {state.markers.slice(-3).map((m, i) => (
            <li key={`${m.atMs}-${i}`} className="flex gap-3 border-t border-line pt-1.5">
              <span className="w-10 shrink-0 font-mono text-xs leading-5 text-faint">
                {formatDuration(m.atMs)}
              </span>
              {m.label}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function Recent() {
  const { loaded, recordings } = useRecordings();
  if (!loaded) {
    return (
      <div className="mt-4 space-y-3" aria-busy="true" aria-label="Loading recordings">
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="aspect-video w-16 !rounded-lg" />
            <div className="flex-1">
              <Skeleton className="h-3 w-32" />
              <Skeleton className="mt-2 h-2.5 w-20" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (!recordings.length)
    return <p className="text-xs text-muted">No recordings in the extension yet.</p>;
  return (
    <div>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-normal">Recent</h2>
        <span className="flex items-center gap-3">
          <button
            type="button"
            onClick={openOfflineLibrary}
            title="This browser's recordings only, without the website"
            className="rounded text-xs text-faint hover:text-ink"
          >
            Offline
          </button>
          <button
            type="button"
            onClick={openLibrary}
            className="rounded text-xs font-medium text-muted hover:text-ink"
          >
            Open library
          </button>
        </span>
      </div>
      <ul className="mt-2 space-y-1">
        {recordings.slice(0, 3).map((r) => (
          <RecentItem
            key={r.id}
            id={r.id}
            name={r.name}
            durationMs={r.durationMs}
            size={r.size}
            thumb={r.thumb}
          />
        ))}
      </ul>
    </div>
  );
}

function RecentItem(props: {
  id: string;
  name: string;
  durationMs: number;
  size: number;
  thumb: Blob | null;
}) {
  const thumb = useObjectUrl(props.thumb);
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          void chrome.tabs.create({
            url: `${WEB_ORIGIN}/library/ext/${encodeURIComponent(props.id)}`,
          });
          window.close();
        }}
        className="flex w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left hover:bg-raised"
      >
        <span
          className={cx(
            'aspect-video w-16 shrink-0 overflow-hidden rounded-lg bg-raised',
            !thumb && 'thumb-placeholder',
          )}
        >
          {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{props.name}</span>
          <span className="text-[11px] tabular-nums text-faint">
            {formatDuration(props.durationMs)} · {formatBytes(props.size)}
          </span>
        </span>
      </button>
    </li>
  );
}

function SignIn({
  onSignedIn,
  onError,
}: {
  onSignedIn: (u: Me) => void;
  onError: (m: string) => void;
}) {
  const signIn = async () => {
    try {
      const r = TEST_LOGIN
        ? await call<{ user: Me }>({
            target: 'background',
            type: 'auth.testSignIn',
            email: 'dev@example.com',
          })
        : await call<{ user: Me }>({ target: 'background', type: 'auth.signIn' });
      onSignedIn(r.user);
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs text-muted">Recording works without an account.</p>
      <Button size="sm" variant="ink" onClick={() => void signIn()}>
        Sign in to share
      </Button>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
