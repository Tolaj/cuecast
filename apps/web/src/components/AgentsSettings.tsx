'use client';

import { BRIDGE_DEFAULT_PORT } from '@cuecast/protocol';
import { Button, Card, Chip, cx } from '@cuecast/ui';
import { useState } from 'react';
import { pair, unpair, useBridge, type BridgeStatus } from '@/lib/bridge-client';
import { toast } from '@/lib/toast';

const JSON_CONFIG = JSON.stringify(
  { mcpServers: { cuecast: { command: 'npx', args: ['-y', 'cuecast-mcp'] } } },
  null,
  2,
);

const CLIENTS = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    kind: 'shell',
    body: 'claude mcp add cuecast -- npx -y cuecast-mcp',
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    kind: 'json',
    hint: 'Add to claude_desktop_config.json (Settings > Developer > Edit Config), then restart Claude Desktop.',
    body: JSON_CONFIG,
  },
  {
    id: 'cursor',
    label: 'Cursor',
    kind: 'json',
    hint: 'Add to ~/.cursor/mcp.json.',
    body: JSON_CONFIG,
  },
] as const;

const STATUS: Record<BridgeStatus, { label: string; tone: 'ok' | 'warn' | 'neutral' | 'danger' }> =
  {
    unpaired: { label: 'Not paired', tone: 'neutral' },
    connecting: { label: 'Connecting', tone: 'warn' },
    unreachable: { label: 'Paired, agent not running', tone: 'neutral' },
    connected: { label: 'Connected', tone: 'ok' },
    'bad-token': { label: 'Code not accepted', tone: 'danger' },
  };

export function AgentsSettings() {
  const bridge = useBridge();
  const [tab, setTab] = useState<(typeof CLIENTS)[number]['id']>('claude-code');
  const [code, setCode] = useState('');
  const [port, setPort] = useState(String(bridge.pairing?.port ?? BRIDGE_DEFAULT_PORT));
  const [error, setError] = useState<string | null>(null);
  const client = CLIENTS.find((c) => c.id === tab)!;
  const status = STATUS[bridge.status];

  const copy = async (t: string) => {
    await navigator.clipboard.writeText(t).catch(() => {});
    toast('Copied');
  };

  return (
    <Card className="scroll-mt-24 p-6">
      <section id="agents" aria-labelledby="agents-title">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="agents-title" className="text-base font-semibold">
              AI agents (MCP)
            </h2>
            <p className="mt-1 max-w-xl text-sm text-muted">
              Let Claude Code, Claude Desktop or Cursor start recordings, add markers and export
              files. The agent talks to this tab through a bridge on your computer. Video never
              leaves your device.
            </p>
          </div>
          <span data-testid="bridge-status" data-status={bridge.status}>
            <Chip tone={status.tone}>{status.label}</Chip>
          </span>
        </div>

        <ol className="mt-6 space-y-6">
          <Step n={1} title="Add the server to your agent">
            <div
              className="mt-3 inline-flex rounded-lg border border-line bg-raised p-0.5 text-xs"
              role="tablist"
            >
              {CLIENTS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === c.id}
                  onClick={() => setTab(c.id)}
                  className={cx(
                    'rounded-md px-3 py-1.5',
                    tab === c.id ? 'bg-surface font-medium shadow-sm' : 'text-muted',
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="mt-3 flex items-start gap-3 rounded-ctl bg-stone-900 px-4 py-3 font-mono text-sm text-stone-100">
              {client.kind === 'shell' && <span className="select-none text-stone-500">$</span>}
              <pre className="flex-1 overflow-x-auto whitespace-pre">{client.body}</pre>
              <button
                type="button"
                onClick={() => copy(client.body)}
                className="rounded-md border border-white/15 px-2.5 py-1 font-sans text-xs text-stone-200 hover:bg-white/10"
              >
                Copy
              </button>
            </div>
            {'hint' in client && <p className="mt-2 text-xs text-muted">{client.hint}</p>}
          </Step>

          <Step n={2} title="Pair this browser">
            {bridge.pairing && bridge.status !== 'bad-token' ? (
              <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted">
                <span>
                  Paired on port <span className="font-mono text-ink">{bridge.pairing.port}</span>.{' '}
                  {bridge.status === 'unreachable' &&
                    'Start your agent and this connects on its own.'}
                </span>
                <Button size="sm" variant="ghost" onClick={unpair}>
                  Unpair
                </Button>
              </div>
            ) : (
              <>
                <p className="mt-1 text-sm text-muted">
                  Ask your agent to run{' '}
                  <code className="rounded bg-raised px-1 font-mono text-xs">cuecast_status</code>{' '}
                  or run{' '}
                  <code className="rounded bg-raised px-1 font-mono text-xs">
                    npx cuecast-mcp pair
                  </code>
                  . Paste the code it shows.
                </p>
                <form
                  className="mt-3 flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    try {
                      pair(code, Number(port) || BRIDGE_DEFAULT_PORT);
                      setError(null);
                      setCode('');
                    } catch (err) {
                      setError((err as Error).message);
                    }
                  }}
                >
                  <label className="sr-only" htmlFor="pairing-code">
                    Pairing code
                  </label>
                  <input
                    id="pairing-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="cc_pair_…"
                    className="w-80 max-w-full rounded-ctl border border-line bg-surface px-3 py-2.5 font-mono text-sm placeholder:text-faint"
                  />
                  <label className="sr-only" htmlFor="pairing-port">
                    Port
                  </label>
                  <input
                    id="pairing-port"
                    value={port}
                    onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
                    inputMode="numeric"
                    title="Bridge port"
                    className="w-24 rounded-ctl border border-line bg-surface px-3 py-2.5 font-mono text-sm"
                  />
                  <Button type="submit" variant="ink">
                    Pair this browser
                  </Button>
                </form>
                {(error || bridge.status === 'bad-token') && (
                  <p role="alert" className="mt-2 text-sm text-danger">
                    {error ?? 'The agent didn’t accept that code. Copy it again from the agent.'}
                  </p>
                )}
              </>
            )}
            <p className="mt-2 text-xs text-muted">
              Only this site and the Cuecast extension can talk to the bridge, and only on
              127.0.0.1.
            </p>
          </Step>

          <Step n={3} title="Try it" muted>
            <p className="mt-1 text-sm text-muted">
              “Record this tab while you walk through the signup flow, add a marker before each
              step, then export it.”
            </p>
          </Step>
        </ol>
      </section>
    </Card>
  );
}

function Step({
  n,
  title,
  muted,
  children,
}: {
  n: number;
  title: string;
  muted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-4">
      <span
        className={cx(
          'grid h-6 w-6 shrink-0 place-items-center rounded-full font-mono text-xs',
          muted ? 'border border-line text-muted' : 'bg-ink text-bg',
        )}
      >
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}
