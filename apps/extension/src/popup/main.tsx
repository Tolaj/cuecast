import { formatBytes, formatDuration } from '@cuecast/core';
import { BRIDGE_DEFAULT_PORT, type Me } from '@cuecast/protocol';
import {
  Button,
  Logo,
  MarkerIcon,
  PauseIcon,
  PlayIcon,
  ScreenIcon,
  Switch,
  cx,
  Skeleton,
} from '@cuecast/ui';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TEST_LOGIN } from '../shared/config';
import { call, type ExtState } from '../shared/messages';
import { useAuth, useExtState, useObjectUrl, usePref, useRecordings } from '../ui/hooks';
import '../ui/styles.css';

const AGENT_NAMES: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude-ai': 'Claude Desktop',
};
const agentLabel = (a: string) => AGENT_NAMES[a.toLowerCase()] ?? a;

function openLibrary() {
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
  void chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
  window.close();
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

  return (
    <div className="w-[360px] bg-surface text-ink">
      <header className="flex items-center justify-between px-4 pb-2 pt-4">
        <Logo height={24} />
        {live ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">
            <span
              className={cx(
                'h-2 w-2 rounded-full bg-accent',
                state.recording === 'recording' && 'animate-rec-pulse',
              )}
            />
            {state.recording === 'paused' ? 'Paused' : 'Recording'}
          </span>
        ) : auth.user ? (
          <button
            type="button"
            onClick={openLibrary}
            title={auth.user.email}
            className="grid h-8 w-8 place-items-center rounded-full bg-raised text-xs font-semibold"
          >
            <span aria-hidden="true">{auth.user.name.slice(0, 1).toUpperCase()}</span>
            <span className="sr-only">Signed in as {auth.user.name}. Open library</span>
          </button>
        ) : auth.user === null ? (
          <SignIn onSignedIn={auth.setUser} onError={setError} />
        ) : null}
      </header>

      <div className="space-y-4 p-4">
        {live ? <Live state={state} run={run} /> : <Ready run={run} />}
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        {!live && <Pairing state={state} />}
        {!live && <Recent />}
      </div>

      <footer className="flex items-center justify-between border-t border-line bg-raised/50 px-4 py-2.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={cx(
              'h-1.5 w-1.5 rounded-full',
              state.bridge === 'connected'
                ? 'bg-ok'
                : state.bridge === 'bad-token'
                  ? 'bg-danger'
                  : 'bg-faint',
            )}
          />
          Agent bridge ·{' '}
          {state.bridge === 'unpaired'
            ? 'not paired'
            : state.bridge === 'unreachable'
              ? 'agent not running'
              : state.bridge}
        </span>
        {live ? (
          <span>Saving to this browser every second.</span>
        ) : state.hostedLinks ? (
          <span>
            Sharing {state.hostedLinks} {state.hostedLinks === 1 ? 'link' : 'links'}
          </span>
        ) : (
          <button type="button" onClick={openLibrary} className="rounded hover:text-ink">
            Open library
          </button>
        )}
      </footer>
    </div>
  );
}

function Ready({ run }: { run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [audio, setAudio] = usePref('audio', true);
  const [mic, setMic] = usePref('mic', false);
  const [micAllowed, setMicAllowed] = useState(true);
  useEffect(() => {
    if (mic) void micGranted().then(setMicAllowed);
  }, [mic]);
  const toggleMic = async (on: boolean) => {
    setMic(on);
    if (on && !(await micGranted())) openMicPermission();
  };
  const record = (source: 'tab' | 'screen') =>
    run(async () => {
      if (mic && !(await micGranted())) {
        openMicPermission();
        return;
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await call({
        target: 'background',
        type: 'record',
        source,
        audio,
        mic,
        ...(tab?.id ? { tabId: tab.id } : {}),
      });
    });
  return (
    <>
      <Button variant="primary" size="lg" className="w-full" onClick={() => void record('tab')}>
        <span
          className="h-3 w-3 rounded-full bg-accent-ink/90 ring-4 ring-accent-ink/25"
          aria-hidden="true"
        />
        Record this tab
      </Button>
      <Button className="w-full py-2.5" onClick={() => void record('screen')}>
        <ScreenIcon />
        Window or screen…
      </Button>
      <div className="flex gap-2 text-xs">
        <label className="flex flex-1 items-center gap-2 rounded-2xl bg-raised px-3 py-2.5">
          <Switch checked={audio} onChange={setAudio} label="Tab and system audio" />
          Tab audio
        </label>
        <label className="flex flex-1 items-center gap-2 rounded-2xl bg-raised px-3 py-2.5">
          <Switch checked={mic} onChange={(on) => void toggleMic(on)} label="Microphone" />
          Microphone
        </label>
      </div>
      {mic && !micAllowed && (
        <p className="rounded-lg bg-raised px-3 py-2 text-xs text-muted">
          Chrome needs your OK once before Cuecast can use the microphone.{' '}
          <button
            type="button"
            onClick={openMicPermission}
            className="font-medium text-ink underline underline-offset-2"
          >
            Allow microphone
          </button>
        </p>
      )}
    </>
  );
}

function Live({
  state,
  run,
}: {
  state: ExtState;
  run: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const send = (type: 'rec.pause' | 'rec.resume' | 'rec.marker' | 'rec.stop') =>
    run(() => call({ target: 'offscreen', type }));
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
      <div className="font-display text-[56px] font-medium leading-none tracking-[-0.04em] tabular-nums">
        {formatDuration(state.elapsedMs)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {state.recording === 'paused' ? (
          <Button onClick={() => void send('rec.resume')}>
            <PlayIcon />
            Resume
          </Button>
        ) : (
          <Button onClick={() => void send('rec.pause')}>
            <PauseIcon />
            Pause
          </Button>
        )}
        <Button onClick={() => void send('rec.marker')}>
          <MarkerIcon />
          Add marker
        </Button>
      </div>
      <Button variant="primary" className="w-full py-3" onClick={() => void send('rec.stop')}>
        <span className="h-3 w-3 rounded-sm bg-accent-ink" aria-hidden="true" />
        Stop and save
      </Button>
      {state.markers.length > 0 && (
        <div>
          <h2 className="font-display text-[15px] font-semibold">
            Markers · {state.markers.length}
          </h2>
          <ol className="mt-2 space-y-0.5 text-sm" aria-live="polite">
            {state.markers.slice(-3).map((m, i, arr) => (
              <li
                key={`${m.atMs}-${i}`}
                className={cx(
                  'flex gap-3 rounded px-1 py-1',
                  i === arr.length - 1 && 'bg-accent-soft',
                )}
              >
                <span className="w-10 shrink-0 text-xs leading-5 tabular-nums text-muted">
                  {formatDuration(m.atMs)}
                </span>
                {m.label}
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

function Pairing({ state }: { state: ExtState }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (state.bridge !== 'unpaired' && state.bridge !== 'bad-token') return null;
  return (
    <form
      className="rounded-2xl bg-raised p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await call({ target: 'offscreen', type: 'bridge.pair', code, port: BRIDGE_DEFAULT_PORT });
          setError(null);
          setCode('');
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <p className="text-sm font-medium">Pair with an AI agent</p>
      <p className="mt-0.5 text-xs text-muted">
        Paste the code from{' '}
        <code className="rounded bg-raised px-1 font-mono text-[11px]">cuecast_status</code> or{' '}
        <code className="rounded bg-raised px-1 font-mono text-[11px]">npx cuecast-mcp pair</code>.
      </p>
      <div className="mt-2.5 flex gap-2">
        <label className="sr-only" htmlFor="pairing-code">
          Pairing code
        </label>
        <input
          id="pairing-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          placeholder="cc_pair_…"
          className="min-w-0 flex-1 rounded-full bg-surface px-3 py-1.5 font-mono text-xs placeholder:text-faint"
        />
        <Button type="submit" variant="ink" size="sm">
          Pair
        </Button>
      </div>
      {(error || state.bridge === 'bad-token') && (
        <p role="alert" className="mt-2 text-[11px] text-danger">
          {error ?? 'The agent didn’t accept that code. Copy it again.'}
        </p>
      )}
    </form>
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
        <h2 className="font-display text-[15px] font-semibold">Recent</h2>
        <button
          type="button"
          onClick={openLibrary}
          className="rounded text-xs font-medium text-muted hover:text-ink"
        >
          Open library
        </button>
      </div>
      <ul className="mt-2 space-y-1">
        {recordings.slice(0, 3).map((r) => (
          <RecentItem
            key={r.id}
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

function RecentItem(props: { name: string; durationMs: number; size: number; thumb: Blob | null }) {
  const thumb = useObjectUrl(props.thumb);
  return (
    <li>
      <button
        type="button"
        onClick={openLibrary}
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
    <Button size="sm" onClick={() => void signIn()}>
      Sign in to share
    </Button>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
