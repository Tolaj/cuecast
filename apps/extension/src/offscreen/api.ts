import { apiErrorSchema } from '@cuecast/protocol';
import { API_ORIGIN } from '../shared/config';
import { call } from '../shared/messages';

/** The service worker owns the tokens (chrome.storage isn't available here) and refreshes them. */
export const getAccessToken = (): Promise<string | null> =>
  call<string | null>({ target: 'background', type: 'auth.token' });

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** JSON request to the API with the extension's bearer token. */
export async function api<T>(
  path: string,
  init: { method?: string; json?: unknown } = {},
): Promise<T> {
  const token = await getAccessToken();
  if (!token) throw new ApiError(401, 'not-signed-in', 'Not signed in');
  const res = await fetch(`${API_ORIGIN}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  });
  if (res.status === 204) return undefined as T;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = apiErrorSchema.safeParse(body);
    throw new ApiError(
      res.status,
      err.success ? err.data.error : 'http-error',
      err.success ? err.data.message : `HTTP ${res.status}`,
    );
  }
  return body as T;
}
