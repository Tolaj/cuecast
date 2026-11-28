/** Build-time settings (Vite env). Defaults suit local development. */
export const API_ORIGIN =
  (import.meta.env.VITE_API_ORIGIN as string | undefined) ?? 'http://localhost:4000';
export const WS_URL =
  (import.meta.env.VITE_WS_URL as string | undefined) ?? 'ws://localhost:4000/ws';
export const WEB_ORIGIN =
  (import.meta.env.VITE_WEB_ORIGIN as string | undefined) ?? 'http://localhost:3000';
export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '';
/** Dev and e2e builds only. */
export const TEST_LOGIN = import.meta.env.VITE_TEST_LOGIN === '1';
export const EXTENSION_VERSION = '0.1.0';
/** E2E builds only: enables test hooks such as seeding recordings. */
export const E2E = import.meta.env.VITE_E2E === '1';
