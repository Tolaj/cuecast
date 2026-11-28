import {
  MAX_INBOX_SKIP,
  answerWaitResponseSchema,
  inboxResponseSchema,
  joinResponseSchema,
  presenceResponseSchema,
  viewerWaitResponseSchema,
  type AnswerWaitResponse,
  type HostRefusal,
  type InboxSession,
  type JoinResponse,
  type Presence,
  type PresenceResponse,
  type Sdp,
  type ViewerWaitResponse,
} from '@cuecast/protocol';

/** The sender's side of HTTP signaling. Throws on network errors; callers retry. */
export interface SenderSignaling {
  presence(p: Presence): Promise<PresenceResponse>;
  /**
   * Waiting viewers of these links, long-polling up to `wait` seconds when there are none.
   * Sessions in `skip` are left out: they're already being connected.
   */
  inbox(deviceId: string, slugs: string[], wait: number, skip?: string[]): Promise<InboxSession[]>;
  /** `ok`, or why this link can't be served any more, or `gone` if the viewer moved on. */
  offer(id: string, sdp: Sdp): Promise<'ok' | 'gone' | HostRefusal>;
  waitAnswer(id: string, wait: number): Promise<AnswerWaitResponse>;
  delivered(id: string, bytes: number): Promise<void>;
  close(id: string): Promise<void>;
}

/** The viewer's side. No account needed: the session key from `join` is the credential. */
export interface ViewerSignaling {
  join(slug: string): Promise<JoinResponse>;
  /** `null` when the session no longer exists. */
  waitOffer(id: string, key: string, wait: number): Promise<ViewerWaitResponse | null>;
  answer(id: string, key: string, sdp: Sdp): Promise<void>;
  leave(id: string, key: string): void;
}

export class SignalingError extends Error {
  constructor(readonly status: number) {
    super(`Signaling request failed (${status})`);
  }
}

/** A fetch against the API, e.g. `(path, init) => fetch('/api' + path, init)` plus auth. */
export type ApiRequest = (path: string, init?: RequestInit) => Promise<Response>;

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function ok(res: Response): Promise<Response> {
  if (!res.ok) throw new SignalingError(res.status);
  return res;
}

export function httpSenderSignaling(request: ApiRequest): SenderSignaling {
  return {
    async presence(p) {
      const res = await ok(await request('/signal/presence', { ...json(p), keepalive: !p.online }));
      return presenceResponseSchema.parse(await res.json());
    },
    async inbox(deviceId, slugs, wait, skip = []) {
      const q = new URLSearchParams({ deviceId, slugs: slugs.join(','), wait: String(wait) });
      if (skip.length) q.set('skip', skip.slice(-MAX_INBOX_SKIP).join(','));
      const res = await ok(await request(`/signal/inbox?${q}`));
      return inboxResponseSchema.parse(await res.json()).sessions;
    },
    async offer(id, sdp) {
      const res = await request(`/signal/${id}/offer`, json({ sdp }));
      if (res.ok) return 'ok';
      if (res.status === 410) {
        const body = (await res.json().catch(() => ({}))) as { error?: HostRefusal };
        return body.error ?? 'revoked';
      }
      if (res.status === 404 || res.status === 409) return 'gone';
      throw new SignalingError(res.status);
    },
    async waitAnswer(id, wait) {
      const res = await request(`/signal/${id}/answer?wait=${wait}`);
      if (res.status === 404) return { state: 'closed' };
      return answerWaitResponseSchema.parse(await (await ok(res)).json());
    },
    async delivered(id, bytes) {
      await ok(await request(`/signal/${id}/delivered`, json({ bytes })));
    },
    async close(id) {
      await request(`/signal/${id}/close`, { ...json({}), keepalive: true }).catch(() => {});
    },
  };
}

/** `base` is the API's URL prefix, e.g. "/api". */
export function httpViewerSignaling(
  base: string,
  fetchImpl: typeof fetch = fetch,
): ViewerSignaling {
  const f = (path: string, init?: RequestInit) =>
    fetchImpl(`${base}${path}`, { cache: 'no-store', ...init });
  return {
    async join(slug) {
      const res = await ok(await f('/signal/join', json({ slug })));
      return joinResponseSchema.parse(await res.json());
    },
    async waitOffer(id, key, wait) {
      const q = new URLSearchParams({ key, wait: String(wait) });
      const res = await f(`/signal/${id}?${q}`);
      if (res.status === 404) return null;
      return viewerWaitResponseSchema.parse(await (await ok(res)).json());
    },
    async answer(id, key, sdp) {
      await ok(await f(`/signal/${id}/answer`, json({ key, sdp })));
    },
    leave(id, key) {
      void f(`/signal/${id}/leave`, { ...json({ key }), keepalive: true }).catch(() => {});
    },
  };
}
