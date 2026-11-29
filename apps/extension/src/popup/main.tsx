import { formatBytes, formatDuration } from '@cuecast/core';
import { BRIDGE_DEFAULT_PORT, type Me } from '@cuecast/protocol';
import { Button, Logo, MarkerIcon, PauseIcon, PlayIcon, cx, Skeleton } from '@cuecast/ui';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TEST_LOGIN, WEB_ORIGIN } from '../shared/config';
import { call, type ExtState } from '../shared/messages';
import { useAuth, useExtState, useObjectUrl, usePref, useRecordings } from '../ui/hooks';
import '../ui/styles.css';

const AGENT_NAMES: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude-ai': 'Claude Desktop',
};
const agentLabel = (a: string) => AGENT_NAMES[a.toLowerCase()] ?? a;

type Source = 'tab' | 'window' | 'screen';
const SOURCES: { value: Source; label: string }[] = [
  { value: 'tab', label: 'Tab' },
  { value: 'window', label: 'Window' },
  { value: 'screen', label: 'Screen' },
];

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
    <div className="w-[360px] bg-surface p-2 text-ink">
      <div className="on-black flex flex-col gap-3.5 rounded-[18px] bg-bg p-4">
        <header className="flex items-center justify-between">
          <Logo height={20} />
          {live ? (
            <span
              className={cx(
                'text-[13px] font-semibold',
                state.recording === 'paused' ? 'text-muted' : 'text-rec',
              )}
            >
              {state.recording === 'paused' ? 'Paused' : 'Recording'}
            </span>
          ) : auth.user ? (
            <button
              type="button"
              onClick={openLibrary}
              title={auth.user.email}
              className="grid h-8 w-8 place-items-center rounded-full bg-ink text-[11px] font-semibold text-bg"
            >
              <span aria-hidden="true">{auth.user.name.slice(0, 1).toUpperCase()}</span>
              <span className="sr-only">Signed in as {auth.user.name}. Open library</span>
            </button>
          ) : null}
        </header>
        {live ? <Live state={state} run={run} /> : <Ready run={run} />}
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
      </div>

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
  const [micAllowed, setMicAllowed] = useState(true);
  useEffect(() => {
    if (mic) void micGranted().then(setMicAllowed);
  }, [mic]);
  const toggleMic = async (on: boolean) => {
    setMic(on);
    if (on && !(await micGranted())) openMicPermission();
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
      <h1 className="text-[26px] font-bold leading-tight tracking-[-0.04em]">
        Record the next demo.
      </h1>
      <div role="radiogroup" aria-label="What to record" className="flex gap-1.5">
        {SOURCES.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={source === o.value}
            onClick={() => setSource(o.value)}
            className={cx(
              'h-13 flex-1 rounded-[14px] border text-[13px] font-semibold',
              source === o.value ? 'border-ink bg-ink text-bg' : 'border-line',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => void record()}
        className="flex h-12 items-center justify-center gap-2.5 rounded-full bg-ink text-sm font-semibold text-bg hover:opacity-85"
      >
        <span className="h-2.5 w-2.5 rounded-full bg-[rgb(209_26_26)]" aria-hidden="true" />
        Start recording
      </button>
      <div className="flex justify-between text-[13px] text-muted">
        {(
          [
            ['Tab and system audio', 'Audio', audio, setAudio],
            ['Microphone', 'Mic', mic, (on: boolean) => void toggleMic(on)],
          ] as const
        ).map(([label, short, on, set]) => (
          <button
            key={label}
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={label}
            onClick={() => set(!on)}
            className="rounded hover:text-ink"
          >
            {short} {on ? 'on' : 'off'}
          </button>
        ))}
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

function Pairing({ state }: { state: ExtState }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (state.bridge !== 'unpaired' && state.bridge !== 'bad-token') return null;
  return (
    <form
      className="rounded-2xl border border-line p-3"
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
          className="min-w-0 flex-1 rounded-full border border-line px-3 py-1.5 font-mono text-xs placeholder:text-faint"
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
        <h2 className="text-sm font-semibold tracking-normal">Recent</h2>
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
