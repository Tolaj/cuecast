import { tokenResponseSchema, meSchema, type Me } from '@cuecast/protocol';
import { z } from 'zod';
import { API_BASE, GOOGLE_CLIENT_ID, TEST_LOGIN } from './shared/config';
import {
  backgroundRequestSchema,
  extStateSchema,
  listen,
  type Envelope,
  type Reply,
} from './shared/messages';

/**
 * Service worker. It can't run MediaRecorder or WebRTC, so it only does what needs extension APIs:
 * sign-in (chrome.identity), token storage, tabCapture stream ids and the offscreen document's
 * lifecycle. Recording, sharing and the MCP bridge run in the offscreen document.
 */

// ---------- Offscreen document ----------

let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  // A document that is still loading already counts as a context but can't answer yet.
  if (creating) return creating;
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: 'offscreen.html',
      reasons: [
        chrome.offscreen.Reason.USER_MEDIA,
        chrome.offscreen.Reason.DISPLAY_MEDIA,
        chrome.offscreen.Reason.WEB_RTC,
      ],
      justification:
        'Records the screen, keeps recordings on this device, and sends shared recordings peer to peer.',
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

async function toOffscreen<T>(msg: Envelope): Promise<T> {
  await ensureOffscreen();
  const reply = (await chrome.runtime.sendMessage(msg)) as Reply<T> | undefined;
  if (!reply) throw new Error('The recorder did not respond');
  if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.code });
  return reply.result;
}

// ---------- Auth ----------

const sessionSchema = z.object({
  accessToken: z.string(),
  accessTokenExpiresAt: z.number(),
  user: meSchema,
});
const persistedSchema = z.object({
  refreshToken: z.string(),
  refreshTokenExpiresAt: z.number(),
  user: meSchema,
});

async function storeTokens(body: unknown): Promise<Me> {
  const parsed = tokenResponseSchema.extend({ user: meSchema }).parse(body);
  // Access token: memory-like session storage. Refresh token: survives browser restarts.
  await chrome.storage.session.set({
    auth: {
      accessToken: parsed.accessToken,
      accessTokenExpiresAt: parsed.accessTokenExpiresAt,
      user: parsed.user,
    },
  });
  await chrome.storage.local.set({
    auth: {
      refreshToken: parsed.refreshToken,
      refreshTokenExpiresAt: parsed.refreshTokenExpiresAt,
      user: parsed.user,
    },
  });
  return parsed.user;
}

async function clearTokens(): Promise<void> {
  await chrome.storage.session.remove('auth');
  await chrome.storage.local.remove('auth');
}

async function postJson(path: string, body: unknown): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

let refreshing: Promise<string | null> | null = null;

/** A valid access token, refreshing (and rotating the refresh token) when it's close to expiring. */
async function getAccessToken(): Promise<string | null> {
  const session = sessionSchema.safeParse((await chrome.storage.session.get('auth')).auth);
  if (session.success && session.data.accessTokenExpiresAt - Date.now() > 60_000)
    return session.data.accessToken;
  refreshing ??= (async () => {
    const stored = persistedSchema.safeParse((await chrome.storage.local.get('auth')).auth);
    // Nothing stored: don't clear, or a sign-in finishing right now would be wiped.
    if (!stored.success) return null;
    if (stored.data.refreshTokenExpiresAt < Date.now()) {
      await clearTokens();
      return null;
    }
    const res = await postJson('/auth/refresh?client=extension', {
      refreshToken: stored.data.refreshToken,
    }).catch(() => null);
    if (!res) return null; // Offline: keep the refresh token for later.
    if (!res.ok) {
      await clearTokens();
      return null;
    }
    await storeTokens(await res.json());
    const fresh = sessionSchema.safeParse((await chrome.storage.session.get('auth')).auth);
    return fresh.success ? fresh.data.accessToken : null;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function currentUser(): Promise<Me | null> {
  const stored = persistedSchema.safeParse((await chrome.storage.local.get('auth')).auth);
  return stored.success ? stored.data.user : null;
}

/** Google sign-in through chrome.identity: an ID token, exchanged with the API for our tokens. */
async function signInWithGoogle(): Promise<Me> {
  if (!GOOGLE_CLIENT_ID) throw new Error('Google sign-in isn’t configured in this build.');
  const nonce = crypto.randomUUID();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', GOOGLE_CLIENT_ID);
  url.searchParams.set('response_type', 'id_token');
  url.searchParams.set('redirect_uri', chrome.identity.getRedirectURL());
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('prompt', 'select_account');
  const redirect = await chrome.identity.launchWebAuthFlow({
    url: url.toString(),
    interactive: true,
  });
  const idToken = new URLSearchParams(new URL(redirect ?? '').hash.slice(1)).get('id_token');
  if (!idToken) throw new Error('Google didn’t return a sign-in token.');
  const res = await postJson('/auth/google?client=extension', { credential: idToken });
  if (!res.ok) throw new Error('Sign-in failed. Try again.');
  return storeTokens(await res.json());
}

async function testSignIn(email: string): Promise<Me> {
  if (!TEST_LOGIN) throw new Error('Test sign-in is disabled in this build.');
  const res = await postJson('/auth/test-login?client=extension', {
    email,
    name: 'Extension Tester',
  });
  if (!res.ok) throw new Error(`Test sign-in failed (${res.status})`);
  return storeTokens(await res.json());
}

async function signOut(): Promise<void> {
  const stored = persistedSchema.safeParse((await chrome.storage.local.get('auth')).auth);
  if (stored.success) {
    await postJson('/auth/logout?client=extension', {
      refreshToken: stored.data.refreshToken,
    }).catch(() => {});
  }
  await clearTokens();
}

const syncOffscreen = () => toOffscreen({ target: 'offscreen', type: 'sync' }).catch(() => {});

// ---------- Tab capture ----------

/**
 * A stream id for a tab, usable in the offscreen document. Works without a picker once the user has
 * invoked the extension on that tab (activeTab); otherwise Chrome refuses and the caller falls back.
 */
async function tabStreamId(tabId?: number): Promise<{ streamId: string; tabId: number }> {
  const id = tabId ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
  if (id === undefined)
    throw Object.assign(new Error('No active tab'), { code: 'needs-user-gesture' });
  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: id });
    return { streamId, tabId: id };
  } catch (e) {
    throw Object.assign(new Error((e as Error).message), { code: 'needs-user-gesture' });
  }
}

const S = chrome.desktopCapture.DesktopCaptureSourceType;
const DESKTOP_SOURCES: Record<
  'tab' | 'window' | 'screen',
  chrome.desktopCapture.DesktopCaptureSourceType[]
> = {
  tab: [S.TAB, S.AUDIO],
  window: [S.WINDOW, S.SCREEN],
  screen: [S.SCREEN, S.WINDOW, S.AUDIO],
};

/**
 * Chrome's own picker. Without a target tab the stream id is usable only by this extension, which
 * is exactly where it's consumed: the offscreen document.
 */
function desktopStreamId(
  source: 'tab' | 'window' | 'screen',
): Promise<{ streamId: string; canRequestAudio: boolean }> {
  return new Promise((resolve, reject) => {
    chrome.desktopCapture.chooseDesktopMedia(DESKTOP_SOURCES[source], (streamId, options) => {
      if (!streamId) {
        reject(
          Object.assign(new Error('Nothing was chosen to record.'), { code: 'picker-cancelled' }),
        );
        return;
      }
      resolve({ streamId, canRequestAudio: !!options?.canRequestAudioTrack });
    });
  });
}

// ---------- Messages ----------

listen('background', backgroundRequestSchema, async (msg) => {
  switch (msg.type) {
    case 'record': {
      // "This tab" from the popup: tabCapture, no picker (the popup click grants activeTab).
      const capture =
        msg.source === 'tab'
          ? { streamId: (await tabStreamId(msg.tabId)).streamId, streamKind: 'tab' as const }
          : await desktopStreamId(msg.source).then((d) => ({
              streamId: d.streamId,
              streamKind: 'desktop' as const,
              canRequestAudio: d.canRequestAudio,
            }));
      return toOffscreen({
        target: 'offscreen',
        type: 'rec.start',
        source: msg.source,
        audio: msg.audio,
        mic: msg.mic,
        ...capture,
      });
    }
    case 'tabStreamId':
      return tabStreamId();
    case 'desktopStreamId':
      return desktopStreamId(msg.source);
    case 'auth.status':
      return { user: await currentUser() };
    case 'site.list':
      return toOffscreen({ target: 'offscreen', type: 'site.list' });
    case 'site.chunk':
      return toOffscreen({ ...msg, target: 'offscreen' });
    case 'auth.signIn': {
      const user = await signInWithGoogle();
      void syncOffscreen();
      return { user };
    }
    case 'auth.testSignIn': {
      const user = await testSignIn(msg.email);
      void syncOffscreen();
      return { user };
    }
    case 'auth.signOut':
      await signOut();
      void syncOffscreen();
      return { user: null };
    case 'auth.token':
      return getAccessToken();
    case 'ensureOffscreen':
      await ensureOffscreen();
      return true;
    case 'push.subscribe':
      return subscribePush(msg.key);
  }
});

/** The parts of the service worker scope we use (the DOM lib doesn't include worker types). */
interface PushWorkerScope {
  registration: { pushManager: PushManager };
  addEventListener(
    type: 'push',
    fn: (event: { waitUntil(p: Promise<unknown>): void }) => void,
  ): void;
}
const worker = self as unknown as PushWorkerScope;

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Extensions may receive pushes without showing a notification, so the server can wake the
 * offscreen sender when a viewer arrives and the extension makes no requests in between.
 */
async function subscribePush(key: string): Promise<PushSubscriptionJSON | null> {
  try {
    const applicationServerKey = keyBytes(key);
    let sub = await worker.registration.pushManager.getSubscription();
    const current = sub?.options.applicationServerKey;
    if (sub && current) {
      const a = new Uint8Array(current);
      if (
        a.length !== applicationServerKey.length ||
        a.some((v, i) => v !== applicationServerKey[i])
      ) {
        await sub.unsubscribe();
        sub = null;
      }
    }
    sub ??= await worker.registration.pushManager.subscribe({
      userVisibleOnly: false,
      applicationServerKey,
    });
    return sub.toJSON();
  } catch {
    // No push service (e.g. Chromium without Google services): the sender long-polls instead.
    return null;
  }
}

worker.addEventListener('push', (event) => {
  event.waitUntil(toOffscreen({ target: 'offscreen', type: 'signal.wake' }).catch(() => undefined));
});

// ---------- Floating controls ----------

const CONTROLS_W = 400;
const CONTROLS_H = 170;
let controlsBusy: Promise<void> = Promise.resolve();

/**
 * While a recording runs, a small window holds its controls. It's a separate window, so a tab
 * recording never captures it; from there it can float above everything ("Keep on top").
 */
function syncControlsWindow(live: boolean): Promise<void> {
  controlsBusy = controlsBusy.then(async () => {
    const { controlsWindowId } = (await chrome.storage.session.get('controlsWindowId')) as {
      controlsWindowId?: number;
    };
    const open =
      controlsWindowId !== undefined &&
      (await chrome.windows.get(controlsWindowId).then(
        () => true,
        () => false,
      ));
    if (live && !open) {
      const near = await chrome.windows.getLastFocused().catch(() => null);
      const base: chrome.windows.CreateData = {
        url: chrome.runtime.getURL('controls.html'),
        type: 'popup',
        width: CONTROLS_W,
        height: CONTROLS_H,
        // In front, so it can't open hidden behind the browser (macOS puts unfocused new windows
        // at the back). From there, "Keep on top" floats it above everything.
        focused: true,
      };
      // Top right of the browser window; Chrome refuses spots it thinks are off screen, so fall
      // back to letting it choose.
      const placed =
        near?.left !== undefined && near.width !== undefined && near.top !== undefined
          ? { left: near.left + near.width - CONTROLS_W - 24, top: near.top + 96 }
          : {};
      const win = await chrome.windows
        .create({ ...base, ...placed })
        .catch(() => chrome.windows.create(base));
      await chrome.storage.session.set({ controlsWindowId: win?.id });
    } else if (!live && open) {
      await chrome.windows.remove(controlsWindowId).catch(() => {});
      await chrome.storage.session.remove('controlsWindowId');
    }
  });
  return controlsBusy.catch(() => {});
}

// Badge mirrors the recorder state broadcast by the offscreen document.
chrome.runtime.onMessage.addListener((raw: unknown) => {
  const msg = raw as { target?: string; type?: string; state?: unknown };
  if (msg?.target !== 'ui' || msg.type !== 'state') return false;
  const state = extStateSchema.safeParse(msg.state);
  if (!state.success) return false;
  const live = state.data.recording === 'recording' || state.data.recording === 'paused';
  void syncControlsWindow(live);
  void chrome.action.setBadgeText({
    text: live ? (state.data.recording === 'paused' ? '❚❚' : 'REC') : '',
  });
  void chrome.action.setBadgeBackgroundColor({ color: '#EA4825' });
  return false;
});

// The offscreen document hosts "keep sharing" links and the MCP bridge, so start it with the browser.
chrome.runtime.onStartup.addListener(() => void ensureOffscreen());
chrome.runtime.onInstalled.addListener(() => void ensureOffscreen());
void ensureOffscreen();
