import { RecordingStore } from '@cuecast/core';
import { tokenResponseSchema, meSchema, type Me } from '@cuecast/protocol';
import { z } from 'zod';
import {
  API_BASE,
  E2E,
  GOOGLE_CLIENT_ID,
  SITE_PORT,
  TEST_LOGIN,
  TOOLBAR_PORT,
  WEB_ORIGIN,
} from './shared/config';
import {
  backgroundRequestSchema,
  extStateSchema,
  frameSchema,
  isFromWebPage,
  levelSchema,
  listen,
  screenSchema,
  setupSchema,
  toolbarRequestSchema,
  type Envelope,
  type ExtState,
  type RecPrefs,
  type Reply,
  type ToolbarEvent,
  type ToolbarRequest,
} from './shared/messages';
import { CONTROLS_WINDOW, keepFloatingSize, resizeFloating } from './shared/float-size';
import { openPermissionWindow } from './shared/permission-window';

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
    void showCursor(id);
    return { streamId, tabId: id };
  } catch (e) {
    throw Object.assign(new Error((e as Error).message), { code: 'needs-user-gesture' });
  }
}

/**
 * Chrome's tab capture leaves the mouse pointer out, so while a tab is recorded we draw one on the
 * page itself. It sits exactly under the real pointer and is removed when the recording ends.
 */
async function showCursor(tabId: number): Promise<void> {
  await chrome.storage.session.set({ cursorTabId: tabId });
  await chrome.scripting
    .executeScript({
      target: { tabId },
      func: () => {
        const w = window as unknown as { __cuecastCursor?: { remove: () => void } };
        if (w.__cuecastCursor) return;
        const host = document.createElement('div');
        host.style.cssText =
          'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none';
        const root = host.attachShadow({ mode: 'closed' });
        root.innerHTML = `<style>
          .c{position:fixed;left:0;top:0;width:22px;height:22px;transform:translate(-100px,-100px);will-change:transform}
          .r{position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;
             border:2px solid rgba(209,26,26,.9);opacity:0;transform:scale(.4)}
          .r.on{animation:p .45s ease-out}
          @keyframes p{from{opacity:1;transform:scale(.4)}to{opacity:0;transform:scale(1.4)}}
        </style>
        <svg class="c" viewBox="0 0 22 22" aria-hidden="true"><path d="M3 2l14 9-6.2 1.4L14 19l-2.6 1.2-3.2-6.6L3 18z"
          fill="#0a0a0a" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>
        <span class="r"></span>`;
        const cursor = root.querySelector('.c') as SVGElement;
        const ring = root.querySelector('.r') as HTMLElement;
        const move = (e: PointerEvent) => {
          cursor.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`;
        };
        const leave = () => (cursor.style.transform = 'translate(-100px,-100px)');
        const click = (e: PointerEvent) => {
          ring.style.left = `${e.clientX}px`;
          ring.style.top = `${e.clientY}px`;
          ring.classList.remove('on');
          void ring.offsetWidth;
          ring.classList.add('on');
        };
        addEventListener('pointermove', move, true);
        addEventListener('pointerdown', click, true);
        document.documentElement.addEventListener('pointerleave', leave);
        document.documentElement.append(host);
        w.__cuecastCursor = {
          remove: () => {
            removeEventListener('pointermove', move, true);
            removeEventListener('pointerdown', click, true);
            document.documentElement.removeEventListener('pointerleave', leave);
            host.remove();
            delete w.__cuecastCursor;
          },
        };
      },
    })
    .catch(() => {
      // Pages Chrome won't let extensions touch (the Web Store, chrome:// pages): no drawn pointer.
    });
}

async function hideCursor(): Promise<void> {
  const { cursorTabId } = (await chrome.storage.session.get('cursorTabId')) as {
    cursorTabId?: number;
  };
  if (cursorTabId === undefined) return;
  await chrome.storage.session.remove('cursorTabId');
  await chrome.scripting
    .executeScript({
      target: { tabId: cursorTabId },
      func: () =>
        (
          window as unknown as { __cuecastCursor?: { remove: () => void } }
        ).__cuecastCursor?.remove(),
    })
    .catch(() => {});
}

// ---------- Messages ----------

listen(
  'background',
  backgroundRequestSchema,
  async (msg, sender) => {
    // The only content script allowed to message us this way is the Cuecast website's bridge.
    if (isFromWebPage(sender) && !sender.url?.startsWith(`${WEB_ORIGIN}/`))
      throw new Error('Not allowed from this page');
    switch (msg.type) {
      case 'record': {
        // "This tab" from the popup: tabCapture, no picker (the popup click grants activeTab).
        // A window or the screen: the recorder asks Chrome's own share picker (getDisplayMedia).
        // chooseDesktopMedia can't be used here: from the worker it has no window to show in, and a
        // pick made in another page can't be used by the recorder.
        const capture =
          msg.source === 'tab'
            ? { streamId: (await tabStreamId(msg.tabId)).streamId, streamKind: 'tab' as const }
            : {};
        return toOffscreen({
          target: 'offscreen',
          type: 'rec.start',
          source: msg.source,
          audio: msg.audio,
          mic: msg.mic,
          ...(msg.camera ? { camera: true } : {}),
          ...(msg.quality ? { quality: msg.quality } : {}),
          ...capture,
        });
      }
      case 'tabStreamId':
        return tabStreamId();
      case 'auth.status':
        return { user: await currentUser() };
      case 'site.list':
        return toOffscreen({ target: 'offscreen', type: 'site.list' });
      case 'site.chunk':
      case 'site.rename':
      case 'site.delete':
      case 'site.share':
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
      case 'permission.granted': {
        // They asked for it and Chrome said yes: switch it on.
        const next = await setup({ [msg.device]: true });
        for (const port of toolbars) {
          tell(port, { type: 'granted', device: msg.device });
          tell(port, { type: 'setup', setup: next });
        }
        return true;
      }
      case 'push.subscribe':
        return subscribePush(msg.key);
      case 'e2e.toolbar':
        if (!E2E) throw new Error('Test hooks are disabled in this build.');
        await showToolbar(await chrome.tabs.get(msg.tabId));
        return true;
    }
  },
  ['site.list', 'site.chunk', 'site.rename', 'site.delete', 'site.share'],
);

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
        width: CONTROLS_WINDOW.width,
        height: CONTROLS_WINDOW.height,
        // In front, so it can't open hidden behind the browser (macOS puts unfocused new windows
        // at the back). From there, "Keep on top" floats it above everything.
        focused: true,
      };
      // Top right of the browser window; Chrome refuses spots it thinks are off screen, so fall
      // back to letting it choose.
      const placed =
        near?.left !== undefined && near.width !== undefined && near.top !== undefined
          ? { left: near.left + near.width - CONTROLS_WINDOW.width - 24, top: near.top + 96 }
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

// ---------- In-page toolbar ----------

/** Every connected toolbar, and those whose controls are floating on top right now. */
const toolbars = new Set<chrome.runtime.Port>();
const floating = new Set<chrome.runtime.Port>();
/** Toolbars showing the camera preview right now. */
const previews = new Set<chrome.runtime.Port>();
/** Toolbars whose recording is starting or running. */
const sessions = new Set<chrome.runtime.Port>();
/** A recording is starting or running: the icon then opens the popup with its controls. */
let busy = false;

const isLive = (r: ExtState['recording']) => r === 'recording' || r === 'paused';

/** The separate controls window is the backup for when nothing is floating. */
async function refreshControls(): Promise<void> {
  const state = await toOffscreen<ExtState>({ target: 'offscreen', type: 'state' }).catch(
    () => null,
  );
  if (state) await syncControlsWindow(isLive(state.recording) && floating.size === 0);
}

/**
 * Clicking the icon puts the toolbar into the current page. On pages Chrome keeps extensions out
 * of (a new tab, settings, the Web Store), the popup opens instead.
 */
async function showToolbar(tab: chrome.tabs.Tab): Promise<void> {
  void ensureOffscreen();
  try {
    if (tab.id === undefined) throw new Error('No tab');
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['toolbar.js'] });
  } catch {
    await openPopup();
  }
}

async function openPopup(): Promise<void> {
  await chrome.action.setPopup({ popup: 'popup.html' });
  try {
    await chrome.action.openPopup();
  } catch {
    // Chrome before 127 can't open it for us.
    await chrome.windows.create({
      url: chrome.runtime.getURL('popup.html'),
      type: 'popup',
      width: 376,
      height: 640,
    });
  } finally {
    if (!busy) await chrome.action.setPopup({ popup: '' });
  }
}

chrome.action.onClicked.addListener((tab) => void showToolbar(tab));

function tell(port: chrome.runtime.Port, event: ToolbarEvent): void {
  try {
    port.postMessage(event);
  } catch {
    // The page went away.
  }
}

function setFloating(port: chrome.runtime.Port, on: boolean): void {
  if (on) floating.add(port);
  else floating.delete(port);
  void refreshControls();
}

async function setup(set?: Partial<RecPrefs>) {
  return setupSchema.parse(
    await toOffscreen({ target: 'offscreen', type: 'prefs', ...(set ? { set } : {}) }),
  );
}

/** The camera runs for the preview only while some toolbar is showing it. */
async function syncPreview(): Promise<void> {
  try {
    await toOffscreen({ target: 'offscreen', type: 'preview', on: previews.size > 0 });
  } catch {
    for (const port of previews) tell(port, { type: 'preview-failed' });
  }
}

async function onToolbar(port: chrome.runtime.Port, msg: ToolbarRequest): Promise<void> {
  switch (msg.type) {
    case 'hello':
      tell(port, { type: 'setup', setup: await setup() });
      return;
    case 'prefs':
      tell(port, { type: 'setup', setup: await setup(msg.set) });
      return;
    case 'allow':
      // The recorder can't show Chrome's prompt, so a window of ours asks once.
      await openPermissionWindow(msg.device);
      return;
    case 'record':
      sessions.add(port);
      if (msg.floating) floating.add(port);
      void tellZoom(port);
      try {
        const { prefs, allowed } = await setup();
        const tabId = port.sender?.tab?.id;
        const zoom = tabId === undefined ? 1 : await chrome.tabs.getZoom(tabId).catch(() => 1);
        // Chrome's share picker asks what to record.
        await toOffscreen({
          target: 'offscreen',
          type: 'rec.start',
          audio: prefs.systemAudio,
          // Record never asks for permission: what isn't allowed is simply left out.
          mic: prefs.mic && allowed.mic,
          camera: prefs.camera && allowed.camera,
          spot: msg.spot,
          zoom,
          quality: { resolution: prefs.resolution, frameRate: prefs.frameRate },
          ...(prefs.micDeviceId ? { micDeviceId: prefs.micDeviceId } : {}),
        });
      } catch (e) {
        floating.delete(port);
        sessions.delete(port);
        const { code, message } = e as Error & { code?: string };
        tell(port, { type: 'failed', message: code === 'picker-cancelled' ? null : message });
      }
      return;
    case 'floating':
      // Also how a toolbar says it is still recording, after this worker restarted.
      sessions.add(port);
      setFloating(port, msg.value);
      return;
    case 'feed': {
      const answer = await toOffscreen<string>({
        target: 'offscreen',
        type: 'camera.feed',
        id: msg.id,
        offer: msg.offer,
      }).catch(() => null);
      tell(port, { type: 'feed-answer', id: msg.id, answer });
      return;
    }
    case 'feed-stop':
      await toOffscreen({ target: 'offscreen', type: 'camera.feed.stop', id: msg.id });
      return;
    case 'face':
      await toOffscreen({ target: 'offscreen', type: 'face.watch' });
      return;
    case 'screen':
      await toOffscreen({ target: 'offscreen', type: 'screen.preview' });
      return;
    case 'camera-position':
      await toOffscreen({ target: 'offscreen', type: 'camera.position', position: msg.position });
      return;
    case 'resize': {
      // Only ever the window this tab floated.
      const tabId = port.sender?.tab?.id;
      if (tabId !== undefined) await resizeFloating(tabId, msg);
      return;
    }
    case 'preview':
      if (msg.on) previews.add(port);
      else previews.delete(port);
      await syncPreview();
      return;
    case 'source': {
      const ok = await toOffscreen({
        target: 'offscreen',
        type: 'rec.source',
        source: msg.source,
        on: msg.on,
      }).then(
        () => true,
        () => false,
      );
      tell(port, { type: 'source-result', source: msg.source, ok });
      return;
    }
    case 'control':
      await toOffscreen({ target: 'offscreen', type: `rec.${msg.action}` });
      return;
    case 'library':
      await chrome.tabs.create({ url: `${WEB_ORIGIN}/library` });
      return;
    case 'ping':
      sessions.add(port);
      return;
  }
}

// The website, when open, hears at once that a recording was saved, renamed or deleted.
const sitePorts = new Set<chrome.runtime.Port>();
new RecordingStore('cuecast').onChange(() => {
  for (const port of sitePorts) {
    try {
      port.postMessage({ type: 'changed' });
    } catch {
      sitePorts.delete(port);
    }
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (
    port.name === SITE_PORT &&
    port.sender?.id === chrome.runtime.id &&
    port.sender.url?.startsWith(`${WEB_ORIGIN}/`)
  ) {
    sitePorts.add(port);
    port.onDisconnect.addListener(() => sitePorts.delete(port));
    return;
  }
  if (port.name !== TOOLBAR_PORT || port.sender?.id !== chrome.runtime.id) return;
  toolbars.add(port);
  port.onMessage.addListener((raw: unknown) => {
    const msg = toolbarRequestSchema.safeParse(raw);
    if (msg.success) void onToolbar(port, msg.data).catch(() => {});
  });
  // Leaving the page closes its floating window; bring the controls window back.
  port.onDisconnect.addListener(() => {
    toolbars.delete(port);
    if (previews.delete(port)) void syncPreview();
    sessions.delete(port);
    if (floating.delete(port)) void refreshControls();
  });
});

/** Putting something on a page exactly where the recording draws it needs the page's zoom. */
async function tellZoom(port: chrome.runtime.Port): Promise<void> {
  const tabId = port.sender?.tab?.id;
  if (tabId === undefined) return;
  const value = await chrome.tabs.getZoom(tabId).catch(() => null);
  if (value !== null) tell(port, { type: 'zoom', value });
}

chrome.tabs.onZoomChange.addListener(({ tabId, newZoomFactor }) => {
  for (const port of sessions)
    if (port.sender?.tab?.id === tabId) tell(port, { type: 'zoom', value: newZoomFactor });
});

// Whether you're still on the page you started from: its window, not another app or window.
chrome.windows.onFocusChanged.addListener((windowId) => {
  void (async () => {
    if (windowId !== chrome.windows.WINDOW_ID_NONE) {
      // Touching a floating window says nothing about where you are.
      const win = await chrome.windows.get(windowId).catch(() => null);
      if (win?.alwaysOnTop) return;
    }
    for (const port of sessions)
      tell(port, { type: 'focus', value: windowId === port.sender?.tab?.windowId });
  })();
});

// Camera pictures go on to the toolbars that show them.
chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
  if ((raw as { type?: unknown })?.type !== 'frame' || isFromWebPage(sender)) return false;
  const msg = frameSchema.safeParse(raw);
  if (msg.success)
    for (const port of new Set([...previews, ...sessions]))
      tell(port, { type: 'frame', data: msg.data.data });
  return false;
});

// Pictures of the recorded screen go on to the toolbar recording it.
chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
  if ((raw as { type?: unknown })?.type !== 'screen' || isFromWebPage(sender)) return false;
  const msg = screenSchema.safeParse(raw);
  if (msg.success) for (const port of sessions) tell(port, { type: 'screen', data: msg.data.data });
  return false;
});

// The sound level goes on to whichever page's controls are floating.
chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
  const msg = levelSchema.safeParse(raw);
  if (msg.success && !isFromWebPage(sender))
    for (const port of floating) tell(port, { type: 'level', level: msg.data.level });
  return false;
});

// Badge, popup and controls follow the recorder state broadcast by the offscreen document.
chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
  const msg = raw as { target?: string; type?: string; state?: unknown };
  if (msg?.target !== 'ui' || msg.type !== 'state' || isFromWebPage(sender)) return false;
  const state = extStateSchema.safeParse(msg.state);
  if (!state.success) return false;
  const live = isLive(state.data.recording);
  busy = state.data.recording !== 'idle';
  void chrome.action.setPopup({ popup: busy ? 'popup.html' : '' });
  for (const port of toolbars) tell(port, { type: 'state', state: state.data });
  void syncControlsWindow(live && floating.size === 0);
  if (!live && state.data.recording === 'idle') void hideCursor();
  void chrome.action.setBadgeText({
    text: live ? (state.data.recording === 'paused' ? '❚❚' : 'REC') : '',
  });
  void chrome.action.setBadgeBackgroundColor({ color: '#EA4825' });
  return false;
});

// The offscreen document hosts "keep sharing" links and the MCP bridge, so start it with the browser.
keepFloatingSize();
chrome.runtime.onStartup.addListener(() => void ensureOffscreen());
chrome.runtime.onInstalled.addListener(() => void ensureOffscreen());
void ensureOffscreen();
