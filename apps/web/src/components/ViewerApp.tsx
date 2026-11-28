'use client';

import {
  ProgressivePlayback,
  ViewerClient,
  httpViewerSignaling,
  extFor,
  msePlayableType,
  formatBytes,
  formatDuration,
  safeFilename,
  type ViewerState,
} from '@cuecast/core';
import { Button, DownloadIcon, ProgressBar, Spinner, cx } from '@cuecast/ui';
import type { PublicLink } from '@cuecast/protocol';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getRtcConfig } from '@/lib/config';
import { e2eEnabled, sha256Hex } from '@/lib/test-hooks';
import { Chapters } from './MarkerTrack';
import { Player, usePlayback } from './Player';
import { SiteFooter } from './SiteFooter';
import { Hero, ViewerHeader } from './SiteHeader';

/** What the server already knows about the link, rendered before any connection. */
function initialState(info: LinkInfo): ViewerState {
  if (info === null) return { kind: 'refused', reason: 'not-found', retryInMs: null };
  if (info && info.status !== 'active')
    return { kind: 'refused', reason: info.status, retryInMs: null };
  return { kind: 'connecting' };
}

/** `null`: the link doesn't exist. `undefined`: the API couldn't be reached, so just try connecting. */
export type LinkInfo = PublicLink | null | undefined;

interface Stream {
  src: string;
  failed: boolean;
}

export function ViewerApp({ slug, info }: { slug: string; info: LinkInfo }) {
  const [state, setState] = useState<ViewerState>(() => initialState(info));
  const [stream, setStream] = useState<Stream | null>(null);
  const playback = usePlayback();
  const clientRef = useRef<ViewerClient | null>(null);
  const streamRef = useRef<ProgressivePlayback | null>(null);
  const final = info === null || (!!info && info.status !== 'active');

  useEffect(() => {
    // Revoked, expired and unknown links are final: no reason to open a connection.
    if (final) return;
    const client = new ViewerClient({
      signaling: httpViewerSignaling('/api'),
      slug,
      getRtcConfig,
      onState: (s) => {
        if (s.kind === 'ready') streamRef.current?.end();
        setState(s);
      },
      // Play while downloading when the browser can decode the stream; otherwise wait for the file.
      onMeta: (meta, resumed) => {
        if (resumed && streamRef.current) return;
        streamRef.current?.destroy();
        streamRef.current = null;
        const type = msePlayableType(meta.codecMime);
        if (!type) return setStream(null);
        const p = new ProgressivePlayback(type, meta.durationMs, () =>
          setStream((cur) => (cur ? { ...cur, failed: true } : cur)),
        );
        streamRef.current = p;
        setStream({ src: p.url, failed: false });
      },
      onChunk: (chunk) => streamRef.current?.append(chunk),
    });
    clientRef.current = client;
    client.start();
    return () => {
      client.stop();
      streamRef.current?.destroy();
      streamRef.current = null;
    };
  }, [slug, final]);

  const streaming =
    !!stream && !stream.failed && (state.kind === 'receiving' || state.kind === 'ready');

  // Lets e2e tests watch progress (e.g. to drop the sender mid-transfer).
  useEffect(() => {
    if (state.kind === 'receiving' && e2eEnabled()) {
      (window as unknown as { __cuecastProgress: number }).__cuecastProgress = state.received;
    }
  }, [state]);

  // Lets e2e tests compare the received file with the original without copying it out.
  useEffect(() => {
    if (state.kind !== 'ready' || !e2eEnabled()) return;
    const { blob, meta, complete } = state.file;
    void sha256Hex(blob).then((sha256) => {
      (window as unknown as { __cuecastReceived: unknown }).__cuecastReceived = {
        sha256,
        size: blob.size,
        expected: meta.size,
        complete,
        progressive: !!stream && !stream.failed,
        resumedFrom: clientRef.current?.resumedFrom ?? 0,
      };
    });
  }, [state, stream]);

  useEffect(() => {
    if (state.kind === 'receiving' || state.kind === 'ready') {
      const meta = state.kind === 'ready' ? state.file.meta : state.meta;
      document.title = `${meta.name} · Cuecast`;
    }
  }, [state]);

  // Server metadata first, so the title and length show before the sender connects.
  const meta =
    state.kind === 'receiving' ? state.meta : state.kind === 'ready' ? state.file.meta : null;
  const known = info?.status === 'active' ? info : null;
  const title = meta?.name ?? known?.title ?? 'Shared recording';
  const durationMs = meta?.durationMs ?? known?.durationMs;
  const size = state.kind === 'ready' ? state.file.blob.size : (meta?.size ?? known?.sizeBytes);
  const markers = meta?.markers ?? [];
  const allowDownload = info?.allowDownload ?? meta?.allowDownload ?? true;
  const thumb = known?.hasThumbnail ? `/api/links/${known.slug}/thumbnail.jpg` : null;

  return (
    <>
      <Hero header={<ViewerHeader />}>
        <div
          id="main"
          tabIndex={-1}
          className="flex flex-col gap-5 outline-none"
          data-testid="viewer"
          data-state={state.kind}
          data-progressive={streaming || undefined}
        >
          {streaming ? (
            // Stays mounted from "receiving" to "ready", so playback isn't interrupted.
            <Player
              playback={playback}
              streamSrc={stream.src}
              markers={markers}
              durationMs={durationMs ?? 0}
            />
          ) : state.kind === 'ready' ? (
            <Player
              playback={playback}
              blob={state.file.blob}
              markers={markers}
              durationMs={durationMs ?? 0}
            />
          ) : (
            <Stage state={state} thumb={thumb} onRetry={() => clientRef.current?.start()} />
          )}

          {streaming && state.kind === 'receiving' && (
            <div className="flex flex-col gap-2" role="status" aria-live="polite">
              <div className="flex items-center gap-4">
                <div className="flex-1">
                  <ProgressBar
                    value={state.meta.size ? (state.received / state.meta.size) * 100 : 0}
                    label="Download progress"
                  />
                </div>
                <span className="font-mono text-xs text-muted" data-testid="progress">
                  {formatBytes(state.received)} of {formatBytes(state.meta.size)}
                </span>
              </div>
              <p className="text-sm text-muted">
                You can start watching now. The rest arrives directly from the sender while you
                watch.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              {meta || known ? (
                <h1 className="text-3xl font-bold tracking-[-0.045em] sm:text-[40px]">{title}</h1>
              ) : (
                <h1 className="text-2xl font-bold text-muted">{title}</h1>
              )}
              {durationMs !== undefined && size !== undefined && (
                <p className="mt-1.5 text-muted">
                  {formatDuration(durationMs)} · {formatBytes(size)}
                  {markers.length ? ` · ${markers.length} chapters` : ''}
                </p>
              )}
            </div>
            {state.kind === 'ready' && <Download file={state.file} allowed={allowDownload} />}
          </div>
          {state.kind === 'ready' && !state.file.complete && (
            <p role="alert" className="text-sm text-warn">
              The file arrived incomplete. It may not play to the end. Reload to try again.
            </p>
          )}
        </div>
      </Hero>

      <main className="mx-auto grid max-w-[1248px] items-start gap-8 px-6 py-10 lg:grid-cols-[minmax(0,1fr)_360px]">
        {markers.length > 0 && (
          <div>
            <Chapters markers={markers} currentMs={playback.currentMs} onSeek={playback.seek} />
          </div>
        )}
        <aside
          className={cx(
            'flex flex-col gap-2.5 rounded-card border border-line p-6',
            markers.length ? 'lg:col-start-2' : 'max-w-[560px]',
          )}
        >
          <h2 className="text-lg font-bold">Sent directly to you</h2>
          <p className="leading-relaxed text-muted">
            {state.kind === 'ready'
              ? "Received directly from the sender's device. It was never uploaded."
              : "This video streams from the sender's computer to your browser. It's never uploaded to a server."}
          </p>
          <Link href="/#demo" className="font-semibold underline underline-offset-4">
            See how it works
          </Link>
        </aside>
      </main>
      <SiteFooter />
    </>
  );
}

function Download({
  file,
  allowed,
}: {
  file: Extract<ViewerState, { kind: 'ready' }>['file'];
  allowed: boolean;
}) {
  const url = useMemo(() => URL.createObjectURL(file.blob), [file.blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  if (!allowed) {
    return (
      <p className="max-w-xs text-right text-xs leading-relaxed text-muted">
        The sender turned off downloads. This discourages saving but can&apos;t prevent it.
      </p>
    );
  }
  return (
    <a
      href={url}
      download={`${safeFilename(file.meta.name)}.${extFor(file.meta.mime)}`}
      className="inline-flex h-11 items-center gap-2 rounded-full border border-line px-5 font-semibold hover:bg-raised"
    >
      <DownloadIcon />
      Download {extFor(file.meta.mime).toUpperCase()}
    </a>
  );
}

function useCountdown(ms: number | null, key: unknown): number | null {
  const [left, setLeft] = useState<number | null>(ms);
  useEffect(() => {
    if (ms === null) return setLeft(null);
    const until = Date.now() + ms;
    setLeft(ms);
    const id = setInterval(() => setLeft(Math.max(0, until - Date.now())), 250);
    return () => clearInterval(id);
  }, [ms, key]);
  return left;
}

type Waiting = Exclude<ViewerState, { kind: 'ready' }>;

const REFUSED = {
  revoked: {
    tag: 'Turned off',
    title: 'This link was turned off',
    body: "The sender revoked it, so the video can't be sent anymore. If you still need it, ask them for a new link.",
  },
  expired: {
    tag: 'Expired',
    title: 'This link has expired',
    body: 'The sender set it to stop working after a while. Ask them to share it again if you need it.',
  },
  'not-found': {
    tag: 'Not found',
    title: "We can't find this link",
    body: 'Check that you copied the whole address.',
  },
  full: {
    tag: 'Busy',
    title: 'Lots of people are watching',
    body: 'The sender can only serve a limited number of viewers at once. A spot usually opens within a minute.',
  },
} as const;

/** What fills the video area before there is a video. */
function Stage({
  state,
  thumb,
  onRetry,
}: {
  state: Waiting;
  thumb: string | null;
  onRetry: () => void;
}) {
  // While waiting for an offline sender the page simply waits: no countdown to show.
  const retryMs = state.kind === 'sender-left' || state.kind === 'refused' ? state.retryInMs : null;
  const left = useCountdown(retryMs, state);

  let tag = 'Connecting';
  let title = 'Reaching the sender…';
  let body: ReactNode = 'Your browser and theirs are introducing themselves.';
  let extra: ReactNode = null;
  let alert = false;

  if (state.kind === 'negotiating') {
    title = 'Opening a direct connection…';
  } else if (state.kind === 'receiving') {
    const pct = state.meta.size ? (state.received / state.meta.size) * 100 : 0;
    tag = `${pct.toFixed(0)}%`;
    title = 'Receiving from the sender';
    body = 'The video plays as soon as it has all arrived.';
    extra = (
      <div className="w-full max-w-sm">
        <ProgressBar value={pct} label="Download progress" />
        <p className="mt-2 font-mono text-xs text-muted" data-testid="progress">
          {formatBytes(state.received)} of {formatBytes(state.meta.size)}
        </p>
      </div>
    );
  } else if (state.kind === 'offline') {
    tag = 'Waiting';
    title = 'Waiting for the sender';
    body =
      state.retryInMs === null
        ? "The sender still hasn't opened Cuecast. The recording lives on their computer, so it can only be sent while Cuecast is open there."
        : "The video lives on their computer. Leave this page open and it starts on its own when they're back.";
  } else if (state.kind === 'sender-left') {
    tag = 'Waiting';
    title = 'The sender went offline';
    body =
      "The sender closed Cuecast before the video finished. Leave this page open and we'll start again when they're back.";
  } else if (state.kind === 'refused') {
    ({ tag, title, body } = REFUSED[state.reason]);
    alert = true;
  } else if (state.kind === 'failed') {
    tag = 'No connection';
    title = "Couldn't connect to the sender";
    body =
      "The sender is online, but a direct connection between your networks couldn't be opened. This usually means a strict firewall or VPN on one side. Try a different network, or turn off the VPN.";
    alert = true;
  }

  const canRetry =
    state.kind === 'failed' || (state.kind === 'offline' && state.retryInMs === null);

  return (
    <div className="relative grid min-h-[340px] place-items-center overflow-hidden rounded-[20px] border border-line bg-surface px-6 py-10 text-center sm:aspect-video">
      {thumb && state.kind !== 'refused' && (
        <img
          src={thumb}
          alt=""
          className="absolute inset-0 h-full w-full object-cover opacity-15 blur-[2px]"
        />
      )}
      <div
        role={alert ? 'alert' : 'status'}
        aria-live="polite"
        className="relative flex max-w-lg flex-col items-center gap-3"
      >
        <span className="inline-flex items-center gap-2 rounded-full border border-line px-3.5 py-1.5 font-mono text-xs">
          {(state.kind === 'connecting' || state.kind === 'negotiating') && <Spinner />}
          {tag}
        </span>
        <h2
          className="text-2xl font-bold sm:text-[32px]"
          data-testid={state.kind === 'refused' ? 'refused-title' : undefined}
        >
          {title}
        </h2>
        <p className="leading-relaxed text-muted">{body}</p>
        {extra}
        {left !== null && (
          <p className="mt-2 inline-flex items-center gap-2 font-mono text-xs text-muted">
            <Spinner />
            Checking again in {Math.ceil(left / 1000)} s
          </p>
        )}
        {canRetry && (
          <Button variant="ink" className="mt-2" onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}
