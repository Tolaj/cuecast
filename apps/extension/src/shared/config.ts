/** Build-time settings (Vite env). Defaults suit local development. */
export const WEB_ORIGIN = (
  (import.meta.env.VITE_WEB_ORIGIN as string | undefined) ?? 'http://localhost:3000'
).replace(/\/$/, '');
/** The API runs inside the web app. */
export const API_BASE = `${WEB_ORIGIN}/api`;
export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '';
/** Dev and e2e builds only. */
export const TEST_LOGIN = import.meta.env.VITE_TEST_LOGIN === '1';
export const EXTENSION_VERSION = '0.1.0';
/** E2E builds only: enables test hooks such as seeding recordings. */
export const E2E = import.meta.env.VITE_E2E === '1';
/** The in-page toolbar talks to the service worker over a port with this name. */
export const TOOLBAR_PORT = 'cuecast-toolbar';
/** The website's bridge listens on a port with this name for changes to the recordings. */
export const SITE_PORT = 'cuecast-site';
