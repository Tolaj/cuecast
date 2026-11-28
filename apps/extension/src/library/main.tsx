import {
  defaultRecordingName,
  downloadBlob,
  extFor,
  fixDuration,
  formatBytes,
  formatDuration,
  getStorageUsage,
  makeThumbnail,
  safeFilename,
  type PendingSession,
  type StorageUsage,
  type StoredRecording,
} from '@cuecast/core';
import type { Link, Me } from '@cuecast/protocol';
import { Button, Chip, CloseIcon, Logo, ProgressBar, SkipLink, cx, AgentIcon } from '@cuecast/ui';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TEST_LOGIN, WEB_ORIGIN } from '../shared/config';
import { call } from '../shared/messages';
import { store, useAuth, useExtState, useObjectUrl, useRecordings } from '../ui/hooks';
import '../ui/styles.css';

function Library() {
  const state = useExtState();
  const auth = useAuth();
  const { loaded, recordings, reload } = useRecordings([state.recording]);
  const [links, setLinks] = useState<Link[]>([]);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [playing, setPlaying] = useState<StoredRecording | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refreshLinks = () =>
    void call<Link[]>({ target: 'offscreen', type: 'links' })
      .then(setLinks)
      .catch(() => setLinks([]));

  useEffect(refreshLinks, [state.hostedLinks, auth.user]);
  useEffect(() => void getStorageUsage().then(setUsage), [recordings]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const signIn = async () => {
    try {
      const r = TEST_LOGIN
        ? await call<{ user: Me }>({
            target: 'background',
            type: 'auth.testSignIn',
            email: 'dev@example.com',
          })
        : await call<{ user: Me }>({ target: 'background', type: 'auth.signIn' });
      auth.setUser(r.user);
    } catch (e) {
      setToast((e as Error).message);
    }
  };

  return (
    <>
      <SkipLink />
      <div className="px-3 pt-3 sm:px-6 sm:pt-6">
        <div className="on-black rounded-panel bg-bg px-6 pb-8">
          <div className="mx-auto max-w-[1120px]">
            <header className="flex min-h-20 flex-wrap items-center gap-4">
              <Logo height={24} />
              <span className="text-[13px] font-medium text-muted">Extension</span>
              <div className="ml-auto flex items-center gap-3">
                <span
                  className={cx(
                    'hidden h-10 items-center gap-2 rounded-full pl-3.5 pr-4 text-[13px] font-medium sm:inline-flex',
                    state.bridge === 'connected'
                      ? 'bg-ok-soft text-ok'
                      : state.bridge === 'bad-token'
                        ? 'bg-warn-soft text-warn'
                        : 'bg-raised text-muted',
                  )}
                >
                  <AgentIcon width={17} height={17} />
                  {state.bridge === 'connected'
                    ? 'Agent connected'
                    : state.bridge === 'bad-token'
                      ? 'Pair agent again'
                      : state.bridge === 'unpaired'
                        ? 'No agent paired'
                        : state.bridge === 'connecting'
                          ? 'Agent connecting'
                          : 'Agent offline'}
                </span>
                <a
                  href={WEB_ORIGIN}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center rounded-full border border-line px-4 text-[13px] font-semibold hover:bg-raised"
                >
                  Open Cuecast web
                </a>
                {auth.user ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    title={auth.user.email}
                    onClick={async () => {
                      await call({ target: 'background', type: 'auth.signOut' });
                      auth.setUser(null);
                    }}
                  >
                    Sign out {auth.user.name.split(' ')[0]}
                  </Button>
                ) : (
                  auth.user === null && (
                    <Button size="sm" variant="ink" onClick={() => void signIn()}>
                      Sign in to share
                    </Button>
                  )
                )}
              </div>
            </header>
            <h1 className="pt-6 text-[clamp(30px,4.4vw,52px)] font-bold leading-[1.05] tracking-[-0.05em]">
              Recordings in the extension
            </h1>
            <p className="mt-3 max-w-2xl text-muted">
              Stored by the Cuecast extension in this browser profile. Recordings you made on the
              Cuecast website stay there. To move one between them, use Export file.
            </p>
          </div>
        </div>
      </div>

      <main id="main" tabIndex={-1} className="mx-auto max-w-[1168px] px-6 pb-24 pt-8 outline-none">
        <Recovery onRecovered={reload} />

        <div className="flex justify-end">
          {usage && (
            <div className="w-64">
              <ProgressBar
                value={Math.max((usage.usage / (usage.quota || 1)) * 100, 1)}
                label="Storage used"
              />
              <p className="mt-2 text-[13px] tabular-nums text-muted">
                {formatBytes(usage.usage)} of {formatBytes(usage.quota)} available
              </p>
            </div>
          )}
        </div>

        {!loaded ? (
          <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="aspect-[4/3] animate-pulse rounded-card bg-raised" />
            ))}
          </div>
        ) : recordings.length === 0 ? (
          <section className="mt-12 border-t border-line pt-10">
            <p className="text-sm font-medium">No recordings in the extension yet</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">
              Click the Cuecast icon in the toolbar and press Start recording.
            </p>
          </section>
        ) : (
          <ul className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3" data-testid="library">
            {recordings.map((rec) => (
              <li key={rec.id}>
                <RecordingCard
                  rec={rec}
                  link={links.find((l) => l.localRecordingId === rec.id && l.status === 'active')}
                  signedIn={!!auth.user}
                  onSignIn={signIn}
                  onPlay={() => setPlaying(rec)}
                  onChanged={() => {
                    reload();
                    refreshLinks();
                  }}
                  onToast={setToast}
                />
              </li>
            ))}
          </ul>
        )}
      </main>

      {playing && <PlayerDialog rec={playing} onClose={() => setPlaying(null)} />}
      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-ink px-5 py-2 text-sm text-bg shadow-[0_16px_40px_-12px_rgb(40_20_10/0.45)]"
        >
          {toast}
        </div>
      )}
    </>
  );
}

function RecordingCard({
  rec,
  link,
  signedIn,
  onSignIn,
  onPlay,
  onChanged,
  onToast,
}: {
  rec: StoredRecording;
  link: Link | undefined;
  signedIn: boolean;
  onSignIn: () => Promise<void>;
  onPlay: () => void;
  onChanged: () => void;
  onToast: (m: string) => void;
}) {
  const thumb = useObjectUrl(rec.thumb);
  const [name, setName] = useState(rec.name);
  const [busy, setBusy] = useState(false);
  const sharing = !!link?.keepSharing;
  useEffect(() => setName(rec.name), [rec.name]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  return (
    <article className="group" data-testid="recording-card">
      <button
        type="button"
        onClick={onPlay}
        aria-label={`Play ${rec.name}`}
        className={cx(
          'relative block aspect-video w-full overflow-hidden rounded-[18px] bg-raised',
          !thumb && 'thumb-placeholder',
          sharing && 'ring-2 ring-ok ring-offset-2 ring-offset-bg',
        )}
      >
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
        <span className="absolute bottom-2.5 right-2.5 rounded-full bg-black/65 px-2 py-0.5 text-xs font-medium tabular-nums text-white">
          {formatDuration(rec.durationMs)}
        </span>
        {rec.markers.length > 0 && (
          <span className="absolute left-2.5 top-2.5 rounded-full bg-black/65 px-2 py-0.5 text-xs font-medium text-white">
            {rec.markers.length} {rec.markers.length === 1 ? 'marker' : 'markers'}
          </span>
        )}
      </button>
      <div className="p-4">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={async () => {
            const next = name.trim() || 'Untitled';
            setName(next);
            if (next !== rec.name) await act(() => store.update(rec.id, { name: next }));
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          maxLength={200}
          aria-label="Recording name"
          className="-mx-1 w-full rounded-md bg-transparent px-1 text-[15px] font-medium"
        />
        <p className="mt-0.5 text-[13px] tabular-nums text-faint">
          {formatBytes(rec.size)} · {extFor(rec.mime).toUpperCase()} ·{' '}
          {new Date(rec.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
        </p>

        {link && sharing && (
          <div className="mt-3 rounded-2xl bg-surface p-3">
            <div className="flex items-center gap-2 text-xs">
              <Chip tone={link.online ? 'ok' : 'neutral'}>
                {link.online ? 'Online' : 'Connecting…'}
              </Chip>
              <span className="text-muted">while this browser is open</span>
            </div>
            <div className="mt-2.5 flex gap-2">
              <input
                readOnly
                value={link.url}
                aria-label="Share link"
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-full bg-raised px-3 py-1.5 text-xs"
              />
              <Button
                size="sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(link.url).catch(() => {});
                  onToast('Link copied');
                }}
              >
                Copy
              </Button>
            </div>
          </div>
        )}

        <div className="mt-4 flex gap-2">
          {link && sharing ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  call({
                    target: 'offscreen',
                    type: 'link.keepSharing',
                    slug: link.slug,
                    value: false,
                  }),
                )
              }
            >
              Stop sharing
            </Button>
          ) : (
            <Button
              variant="ink"
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  if (!signedIn) await onSignIn();
                  const r = await call<{ url: string }>({
                    target: 'offscreen',
                    type: 'share',
                    recordingId: rec.id,
                  });
                  await navigator.clipboard.writeText(r.url).catch(() => {});
                  onToast('Link created and copied');
                })
              }
            >
              Share
            </Button>
          )}
          <Button
            variant={sharing ? 'ghost' : 'secondary'}
            size="sm"
            onClick={() => downloadBlob(rec.blob, `${safeFilename(rec.name)}.${extFor(rec.mime)}`)}
          >
            Export file
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            disabled={busy}
            onClick={() => {
              const msg = link
                ? 'Delete this recording from the extension? Its link stops working. This cannot be undone.'
                : 'Delete this recording from the extension? This cannot be undone.';
              if (!window.confirm(msg)) return;
              void act(async () => {
                await store.delete(rec.id);
                await call({ target: 'offscreen', type: 'sync' });
              });
            }}
          >
            Delete
          </Button>
        </div>
      </div>
    </article>
  );
}

/** Recordings the offscreen recorder was writing when the browser closed or crashed. */
function Recovery({ onRecovered }: { onRecovered: () => void }) {
  const [sessions, setSessions] = useState<PendingSession[]>([]);
  useEffect(() => {
    void (async () => {
      const all = await store.listPending();
      const held = new Set(((await navigator.locks.query()).held ?? []).map((l) => l.name));
      setSessions(all.filter((s) => s.chunkCount > 0 && !held.has(`cuecast-rec-${s.id}`)));
    })();
  }, []);
  const s = sessions[0];
  if (!s) return null;
  const drop = () => setSessions((l) => l.slice(1));
  return (
    <div
      role="alert"
      className="flex flex-wrap items-start gap-4 rounded-[22px] bg-warn-soft px-6 py-5"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">We found an unfinished recording</p>
        <p className="mt-0.5 text-sm text-muted">
          The browser closed while recording on{' '}
          {new Date(s.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.
          About {formatDuration(s.elapsedMs)} was saved.
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            if (!window.confirm('Discard this unfinished recording? This cannot be undone.'))
              return;
            await store.deletePending(s.id);
            drop();
          }}
        >
          Discard
        </Button>
        <Button
          variant="ink"
          size="sm"
          onClick={async () => {
            const blob = await store.pendingBlob(s.id);
            if (blob?.size) {
              await store.save({
                id: crypto.randomUUID(),
                name: s.title?.trim() || `${defaultRecordingName(s.startedAt)} (recovered)`,
                createdAt: s.startedAt,
                durationMs: s.elapsedMs,
                mime: s.mime,
                ...(s.codecMime ? { codecMime: s.codecMime } : {}),
                size: blob.size,
                markers: s.markers,
                blob,
                thumb: await makeThumbnail(blob).catch(() => null),
              });
            }
            await store.deletePending(s.id);
            drop();
            onRecovered();
          }}
        >
          Save to library
        </Button>
      </div>
    </div>
  );
}

function PlayerDialog({ rec, onClose }: { rec: StoredRecording; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    const v = videoRef.current;
    if (!v) return;
    const url = URL.createObjectURL(rec.blob);
    fixDuration(v);
    v.src = url;
    void v.play().catch(() => {});
    return () => {
      v.pause();
      URL.revokeObjectURL(url);
    };
  }, [rec]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="player-title"
      className="m-auto w-[min(960px,calc(100vw-48px))] max-w-none overflow-hidden rounded-[28px] bg-surface p-0 text-ink shadow-[0_32px_80px_-24px_rgb(30_15_5/0.45)] backdrop:bg-black/60"
    >
      <div className="flex items-center gap-3 border-b border-line px-5 py-3">
        <h2 id="player-title" className="truncate text-[15px] font-semibold">
          {rec.name}
        </h2>
        <button
          type="button"
          onClick={() => ref.current?.close()}
          aria-label="Close"
          className="ml-auto grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-raised"
        >
          <CloseIcon />
        </button>
      </div>
      <video ref={videoRef} controls playsInline className="aspect-video w-full bg-black" />
      {rec.markers.length > 0 && (
        <ol className="max-h-48 overflow-y-auto px-3 py-2 text-sm">
          {rec.markers.map((m, i) => (
            <li key={`${m.atMs}-${i}`}>
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current;
                  if (v) v.currentTime = m.atMs / 1000;
                }}
                className="flex w-full gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-raised"
              >
                <span className="w-10 shrink-0 text-xs leading-5 tabular-nums text-muted">
                  {formatDuration(m.atMs)}
                </span>
                {m.label}
              </button>
            </li>
          ))}
        </ol>
      )}
    </dialog>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Library />
  </StrictMode>,
);
