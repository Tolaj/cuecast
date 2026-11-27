import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  BRIDGE_MAX_PAYLOAD,
  bridgeClientMessageSchema,
  bridgeMethods,
  type BridgeErrorCode,
  type BridgeMethod,
  type BridgeParams,
  type BridgeResult,
  type BridgeServerMessage,
} from '@cuecast/protocol';
import { WebSocketServer, type WebSocket } from 'ws';

export const SERVER_VERSION = '0.1.0';
const HELLO_TIMEOUT_MS = 5000;

export class BridgeError extends Error {
  constructor(
    readonly code: BridgeErrorCode | 'no-client' | 'timeout' | 'disconnected',
    message: string,
  ) {
    super(message);
  }
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Client {
  ws: WebSocket;
  kind: 'web' | 'extension';
  version: string;
}

export interface BridgeOptions {
  port: number;
  pairingToken: string;
  allowedOrigins: string[];
  log?: (msg: string) => void;
}

function sameToken(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Localhost WebSocket server that a paired Cuecast client connects to. Only one client is active at
 * a time; a newer one replaces the old. Bound to 127.0.0.1, so nothing off this machine can reach it,
 * and Origin is checked so other websites in the same browser can't either.
 */
export class Bridge {
  private wss: WebSocketServer | null = null;
  private client: Client | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private waiters = new Set<() => void>();
  private readonly log: (msg: string) => void;
  listening = false;
  listenError: string | null = null;

  constructor(private readonly opts: BridgeOptions) {
    this.log = opts.log ?? (() => {});
  }

  get connected(): boolean {
    return !!this.client;
  }

  get clientKind(): Client['kind'] | null {
    return this.client?.kind ?? null;
  }

  async start(): Promise<void> {
    const allowed = new Set(this.opts.allowedOrigins);
    const hosts = new Set([`127.0.0.1:${this.opts.port}`, `localhost:${this.opts.port}`]);
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port: this.opts.port,
      maxPayload: BRIDGE_MAX_PAYLOAD,
      verifyClient: ({ req }: { req: IncomingMessage }) => {
        // Host check blocks DNS-rebinding pages; Origin check blocks every other website.
        const origin = req.headers.origin ?? '';
        const host = req.headers.host ?? '';
        const ok = allowed.has(origin) && hosts.has(host);
        if (!ok) this.log(`rejected bridge connection from origin "${origin}"`);
        return ok;
      },
    });
    this.wss = wss;
    await new Promise<void>((resolve) => {
      wss.once('listening', () => {
        this.listening = true;
        resolve();
      });
      wss.once('error', (err: NodeJS.ErrnoException) => {
        this.listenError =
          err.code === 'EADDRINUSE'
            ? `Port ${this.opts.port} is in use, probably by another cuecast-mcp. Set CUECAST_BRIDGE_PORT to use another port.`
            : err.message;
        this.log(`bridge failed to start: ${this.listenError}`);
        resolve();
      });
    });
    wss.on('connection', (ws) => this.onConnection(ws));
  }

  private onConnection(ws: WebSocket): void {
    let authed = false;
    const helloTimer = setTimeout(() => ws.close(4001, 'hello timeout'), HELLO_TIMEOUT_MS);
    const send = (m: BridgeServerMessage) =>
      ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return ws.close(4002, 'text only');
      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        return ws.close(4002, 'bad json');
      }
      const parsed = bridgeClientMessageSchema.safeParse(json);
      if (!parsed.success) return ws.close(4002, 'bad message');
      const msg = parsed.data;

      if (!authed) {
        if (msg.type !== 'hello' || !sameToken(msg.token, this.opts.pairingToken)) {
          send({ type: 'bye', reason: 'bad-token' });
          return ws.close(4003, 'bad token');
        }
        authed = true;
        clearTimeout(helloTimer);
        const previous = this.client;
        this.client = { ws, kind: msg.client, version: msg.version };
        if (previous) {
          previous.ws.send(
            JSON.stringify({ type: 'bye', reason: 'replaced' } satisfies BridgeServerMessage),
          );
          previous.ws.close(4004, 'replaced');
        }
        send({ type: 'welcome', serverVersion: SERVER_VERSION });
        this.log(`${msg.client} client connected`);
        for (const w of this.waiters) w();
        return;
      }

      if (msg.type === 'response') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.result);
        else
          p.reject(
            new BridgeError(msg.error?.code ?? 'internal', msg.error?.message ?? 'Request failed'),
          );
      }
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (this.client?.ws !== ws) return;
      this.client = null;
      this.log('client disconnected');
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new BridgeError('disconnected', 'The Cuecast tab or extension disconnected.'));
        this.pending.delete(id);
      }
    });
  }

  /** Resolves true once a client is connected, or false after `ms`. */
  waitForClient(ms: number): Promise<boolean> {
    if (this.client) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (v: boolean) => {
        clearTimeout(timer);
        this.waiters.delete(onConnect);
        resolve(v);
      };
      const onConnect = () => done(true);
      const timer = setTimeout(() => done(false), ms);
      this.waiters.add(onConnect);
    });
  }

  /** Sends a request to the client and validates the result against the method's schema. */
  async request<M extends BridgeMethod>(
    method: M,
    params: BridgeParams<M>,
    timeoutMs = 15_000,
  ): Promise<BridgeResult<M>> {
    const client = this.client;
    if (!client) throw new BridgeError('no-client', 'No Cuecast tab or extension is connected.');
    const spec = bridgeMethods[method];
    const id = this.nextId++;
    const raw = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new BridgeError(
            'timeout',
            `Cuecast didn't answer "${method}" within ${Math.round(timeoutMs / 1000)} s.`,
          ),
        );
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      client.ws.send(
        JSON.stringify({ type: 'request', id, method, params: spec.params.parse(params) }),
      );
    });
    const result = spec.result.safeParse(raw);
    if (!result.success)
      throw new BridgeError('internal', `Cuecast sent an invalid "${method}" result.`);
    return result.data as BridgeResult<M>;
  }

  async close(): Promise<void> {
    if (this.client) {
      this.client.ws.send(
        JSON.stringify({ type: 'bye', reason: 'shutdown' } satisfies BridgeServerMessage),
      );
    }
    for (const ws of this.wss?.clients ?? []) ws.terminate();
    await new Promise<void>((r) => (this.wss ? this.wss.close(() => r()) : r()));
  }
}
