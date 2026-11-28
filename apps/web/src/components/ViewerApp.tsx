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
import {
  BlockedIcon,
  Button,
  CheckIcon,
  ClockIcon,
  DownloadIcon,
  LockIcon,
  ProgressBar,
  PulseLineIcon,
  Spinner,
  cx,
} from '@cuecast/ui';
import type { PublicLink } from '@cuecast/protocol';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getRtcConfig } from '@/lib/config';
import { e2eEnabled, sha256Hex } from '@/lib/test-hooks';
import { ViewerHeader } from './SiteHeader';
import { Player } from './Player';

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

  return (
    <>
      <ViewerHeader />
      <main id="main" tabIndex={-1} className="outline-none mx-auto max-w-[1120px] px-6 py-10">
        {streaming && (state.kind === 'receiving' || state.kind === 'ready') ? (
          <Streaming
            state={state}
            streamSrc={stream.src}
            allowDownload={
              info?.allowDownload ??
              (state.kind === 'ready' ? state.file.meta : state.meta).allowDownload
            }
          />
        ) : state.kind === 'ready' ? (
          <Ready
            state={state}
            allowDownload={info?.allowDownload ?? state.file.meta.allowDownload}
          />
        ) : (
          <Waiting state={state} info={info} onRetry={() => clientRef.current?.start()} />
        )}
      </main>
    </>
  );
}

function Waiting({
  state,
  info,
  onRetry,
}: {
  state: Exclude<ViewerState, { kind: 'ready' }>;
  info: LinkInfo;
  onRetry: () => void;
}) {
  const live = state.kind === 'receiving' ? state.meta : null;
  // Server metadata first so the title and length show before the sender connects.
  const meta =
    live ??
    (info?.status === 'active'
      ? {
          name: info.title,
          durationMs: info.durationMs,
          size: info.sizeBytes,
          markers: [] as unknown[],
        }
      : null);
  const thumb =
    info?.status === 'active' && info.hasThumbnail ? `/api/links/${info.slug}/thumbnail.jpg` : null;

  return (
    <div className="mx-auto max-w-[880px]" data-testid="viewer" data-state={state.kind}>
      <p className="text-[15px] text-muted">Someone sent you a recording</p>
      <h1 className="mt-2 text-[36px] font-semibold leading-tight sm:text-[44px]">
        {meta?.name ?? 'Shared recording'}
      </h1>
      {meta && (
        <p className="mt-2 text-[15px] tabular-nums text-muted">
          {formatDuration(meta.durationMs)} · {formatBytes(meta.size)}
          {meta.markers.length ? ` · ${meta.markers.length} chapters` : ''}
        </p>
      )}
      <div className="relative mt-8 overflow-hidden rounded-[28px] bg-raised">
        <div
          className={cx(
            'aspect-video',
            !thumb && 'thumb-placeholder',
            (state.kind === 'offline' || state.kind === 'sender-left') && 'opacity-60 grayscale',
          )}
        >
          {thumb && <img src={thumb} alt="" className="h-full w-full object-cover blur-[2px]" />}
        </div>
        <div className="absolute inset-0 grid place-items-center bg-bg/90 p-6 backdrop-blur-sm">
          <StatusCard state={state} onRetry={onRetry} />
        </div>
      </div>
      <PrivacyNote />
    </div>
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

function StatusCard({
  state,
  onRetry,
}: {
  state: Exclude<ViewerState, { kind: 'ready' }>;
  onRetry: () => void;
}) {
  // While waiting for an offline sender the page simply waits: no countdown to show.
  const retryMs = state.kind === 'sender-left' || state.kind === 'refused' ? state.retryInMs : null;
  const left = useCountdown(retryMs, state);
  const countdown =
    left !== null ? (
      <p className="mt-6 inline-flex items-center gap-2 rounded-full bg-surface px-3.5 py-1.5 text-xs font-medium tabular-nums text-muted">
        <Spinner />
        Checking again in {Math.ceil(left / 1000)} s
      </p>
    ) : null;

  switch (state.kind) {
    case 'connecting':
    case 'negotiating':
      return (
        <Panel role="status">
          <div className="flex items-center gap-3 text-sm font-medium">
            <Spinner />
            {state.kind === 'connecting' ? 'Reaching the sender…' : 'Opening a direct connection…'}
          </div>
          <Steps done={state.kind === 'negotiating' ? 1 : 0} />
        </Panel>
      );
    case 'receiving': {
      const pct = state.meta.size ? (state.received / state.meta.size) * 100 : 0;
      return (
        <Panel role="status">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">Receiving from the sender</span>
            <span className="tabular-nums text-muted">{pct.toFixed(0)}%</span>
          </div>
          <div className="mt-3">
            <ProgressBar value={pct} label="Download progress" />
          </div>
          <p className="mt-2 text-xs font-medium tabular-nums text-muted" data-testid="progress">
            {formatBytes(state.received)} of {formatBytes(state.meta.size)}
          </p>
          <Steps done={2} />
        </Panel>
      );
    }
    case 'offline':
    case 'sender-left':
      return (
        <Panel role="status" center>
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-warn-soft">
            <span className="h-3 w-3 animate-rec-pulse rounded-full bg-warn" />
          </div>
          <h2 className="mt-5 text-2xl font-semibold">
            {state.kind === 'offline' ? 'Waiting for the sender' : 'The sender went offline'}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {state.kind === 'sender-left'
              ? "The sender closed Cuecast before the video finished. Leave this page open and we'll start again when they're back."
              : state.retryInMs === null
                ? "The sender still hasn't opened Cuecast. The recording lives on their computer, so it can only be sent while Cuecast is open there."
                : "This recording lives on the sender's computer, not on a server. It can only be sent while they have Cuecast open. Leave this page open and it will start on its own."}
          </p>
          {state.kind === 'offline' && state.retryInMs === null ? (
            <Button variant="ink" className="mt-6" onClick={onRetry}>
              Try again
            </Button>
          ) : (
            countdown
          )}
        </Panel>
      );
    case 'refused':
      return <Refused reason={state.reason}>{countdown}</Refused>;
    case 'failed':
      return (
        <Panel role="alert" center>
          <Icon tone="danger">
            <PulseLineIcon width={20} height={20} />
          </Icon>
          <h2 className="mt-5 text-2xl font-semibold">Couldn&apos;t connect to the sender</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            The sender is online, but a direct connection between your networks couldn&apos;t be
            opened. This usually means a strict firewall or VPN on one side. Try a different
            network, or turn off the VPN.
          </p>
          <Button variant="ink" className="mt-6" onClick={onRetry}>
            Try again
          </Button>
        </Panel>
      );
  }
}

function Refused({
  reason,
  children,
}: {
  reason: 'revoked' | 'expired' | 'full' | 'not-found';
  children: ReactNode;
}) {
  const copy = {
    revoked: {
      icon: <BlockedIcon width={20} height={20} />,
      title: 'This link was turned off',
      body: "The sender revoked it, so the video can't be sent anymore. If you still need it, ask them for a new link.",
    },
    expired: {
      icon: <ClockIcon width={20} height={20} />,
      title: 'This link has expired',
      body: 'The sender set it to stop working after a while. Ask them to share it again if you need it.',
    },
    'not-found': {
      icon: <span className="font-display text-lg font-semibold">?</span>,
      title: "We can't find this link",
      body: 'Check that you copied the whole address.',
    },
    full: {
      icon: <span className="h-2.5 w-2.5 rounded-full bg-warn" />,
      title: 'Lots of people are watching',
      body: 'The sender can only serve a limited number of viewers at once. A spot usually opens within a minute.',
    },
  }[reason];
  return (
    <Panel role="alert" center>
      <Icon>{copy.icon}</Icon>
      <h2 className="mt-5 text-2xl font-semibold" data-testid="refused-title">
        {copy.title}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">{copy.body}</p>
      {children}
    </Panel>
  );
}

function Ready({
  state,
  allowDownload,
}: {
  state: Extract<ViewerState, { kind: 'ready' }>;
  allowDownload: boolean;
}) {
  const { blob, meta } = state.file;
  return (
    <div data-testid="viewer" data-state="ready">
      <div className="overflow-hidden rounded-[28px] bg-black">
        <Player blob={blob} markers={meta.markers} durationMs={meta.durationMs} />
      </div>
      <ReadyDetails state={state} allowDownload={allowDownload} />
    </div>
  );
}

/**
 * Plays from MediaSource while the file arrives. Stays mounted from "receiving" to "ready" so
 * playback isn't interrupted when the download finishes.
 */
function Streaming({
  state,
  streamSrc,
  allowDownload,
}: {
  state: Extract<ViewerState, { kind: 'receiving' | 'ready' }>;
  streamSrc: string;
  allowDownload: boolean;
}) {
  const meta = state.kind === 'ready' ? state.file.meta : state.meta;
  const pct = state.kind === 'receiving' && meta.size ? (state.received / meta.size) * 100 : 100;
  return (
    <div data-testid="viewer" data-state={state.kind} data-progressive="true">
      <div className="overflow-hidden rounded-[28px] bg-black">
        <Player streamSrc={streamSrc} markers={meta.markers} durationMs={meta.durationMs} />
      </div>
      {state.kind === 'receiving' ? (
        <div className="mt-6" role="status" aria-live="polite">
          <h1 className="text-[32px] font-semibold leading-tight">{meta.name}</h1>
          <div className="mt-4 flex items-center gap-4">
            <div className="flex-1">
              <ProgressBar value={pct} label="Download progress" />
            </div>
            <span className="text-xs font-medium tabular-nums text-muted" data-testid="progress">
              {formatBytes(state.received)} of {formatBytes(meta.size)}
            </span>
          </div>
          <p className="mt-2 text-sm text-muted">
            You can start watching now. The rest arrives directly from the sender while you watch.
          </p>
        </div>
      ) : (
        <ReadyDetails state={state} allowDownload={allowDownload} />
      )}
    </div>
  );
}

function ReadyDetails({
  state,
  allowDownload,
}: {
  state: Extract<ViewerState, { kind: 'ready' }>;
  allowDownload: boolean;
}) {
  const { blob, meta } = state.file;
  const downloadUrl = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(downloadUrl), [downloadUrl]);

  return (
    <>
      <div className="mt-8 flex flex-wrap items-start justify-between gap-6">
        <div>
          <h1 className="text-[32px] font-semibold leading-tight">{meta.name}</h1>
          <p className="mt-1.5 text-[15px] tabular-nums text-muted">
            {formatDuration(meta.durationMs)} · {formatBytes(blob.size)} · recorded{' '}
            {new Date(meta.createdAt).toLocaleDateString([], {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </p>
        </div>
        {allowDownload ? (
          <a
            href={downloadUrl}
            download={`${safeFilename(meta.name)}.${extFor(meta.mime)}`}
            className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 text-[15px] font-medium text-bg hover:opacity-85"
          >
            <DownloadIcon />
            Download {extFor(meta.mime).toUpperCase()}
          </a>
        ) : (
          <p className="max-w-xs text-right text-xs leading-relaxed text-muted">
            The sender turned off downloads. This discourages saving but can&apos;t prevent it.
          </p>
        )}
      </div>
      {!state.file.complete && (
        <p role="alert" className="mt-4 text-sm text-warn">
          The file arrived incomplete. It may not play to the end. Reload to try again.
        </p>
      )}
      <p className="mt-6 flex items-center gap-2 text-sm text-muted">
        <CheckIcon className="text-ok" />
        Received directly from the sender&apos;s device. It was never uploaded.
      </p>
    </>
  );
}

function Panel({
  children,
  center,
  role,
}: {
  children: ReactNode;
  center?: boolean;
  role: 'status' | 'alert';
}) {
  return (
    <div
      role={role}
      aria-live="polite"
      className={cx('w-full max-w-[440px]', center && 'text-center')}
    >
      {children}
    </div>
  );
}

function Icon({ children, tone }: { children: ReactNode; tone?: 'danger' }) {
  return (
    <div
      className={cx(
        'mx-auto grid h-12 w-12 place-items-center rounded-full bg-surface',
        tone === 'danger' ? 'text-danger' : 'text-muted',
      )}
    >
      {children}
    </div>
  );
}

function Steps({ done }: { done: number }) {
  const steps = ['Found the sender', 'Opened a direct connection', 'Receiving the video'];
  return (
    <ol className="mt-5 space-y-2.5 text-left text-sm">
      {steps.map((s, i) => (
        <li
          key={s}
          className={cx(
            'flex items-center gap-3',
            i < done ? 'text-muted' : i === done ? 'font-medium' : 'text-faint',
          )}
        >
          {i < done ? (
            <CheckIcon className="text-ok" />
          ) : (
            <span className="grid h-4 w-4 place-items-center">
              <span
                className={cx(
                  'h-2 w-2 rounded-full',
                  i === done ? 'animate-rec-pulse bg-accent' : 'bg-line',
                )}
              />
            </span>
          )}
          {s}
        </li>
      ))}
    </ol>
  );
}

function PrivacyNote() {
  return (
    <p className="mt-6 flex items-center gap-2 text-sm text-muted">
      <LockIcon />
      This video comes straight from the sender&apos;s device. It&apos;s never uploaded to a server.
    </p>
  );
}
