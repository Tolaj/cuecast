import { createHash } from 'node:crypto';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import AxeBuilder from '@axe-core/playwright';
import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { CAPTURE_TARGET_TITLE } from '../playwright.config';
import { receivedFile, signIn } from './helpers';

const here = fileURLToPath(new URL('.', import.meta.url));
const EXT_DIR = resolve(here, '../../apps/extension/dist');
const MCP_DIR = resolve(here, '../../apps/mcp');
const EXT_ID = 'bellaghpfgphillbcbooimdnhejkhghp';
const BRIDGE_PORT = 47851;

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n');
const jsonOf = <T>(r: ToolResult): T =>
  JSON.parse(textOf(r).split('\n\n').slice(1).join('\n\n')) as T;

/** Chromium with the unpacked extension. Extensions need a persistent profile. */
async function launchWithExtension({
  allowDevices = true,
  args = [],
  ...opts
}: {
  args?: string[];
  viewport?: null;
  deviceScaleFactor?: undefined;
  /** False: Chrome hasn't allowed the camera or microphone, as on a first visit. */
  allowDevices?: boolean;
} = {}): Promise<BrowserContext> {
  const profile = await mkdtemp(join(tmpdir(), 'cuecast-ext-profile-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    ...opts,
    args: [
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      ...(allowDevices ? ['--use-fake-ui-for-media-stream'] : []),
      '--use-fake-device-for-media-stream',
      `--auto-select-tab-capture-source-by-title=${CAPTURE_TARGET_TITLE}`,
      '--enable-usermedia-screen-capturing',
      '--allow-http-screen-capture',
      // Chrome's desktop picker (desktopCapture) picks the capture target tab by its title.
      `--auto-select-desktop-capture-source=${CAPTURE_TARGET_TITLE}`,
      ...args,
    ],
  });
  // The worker starts the offscreen document on install.
  if (!ctx.serviceWorkers().length) await ctx.waitForEvent('serviceworker');
  return ctx;
}

/** Any extension page can message the worker and the offscreen document. */
async function extensionPage(ctx: BrowserContext): Promise<Page> {
  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${EXT_ID}/popup.html`);
  // The recorder lives in the offscreen document; wait until it can answer.
  await send(page, { target: 'background', type: 'ensureOffscreen' });
  return page;
}

async function send<T>(page: Page, msg: object): Promise<T> {
  const reply = await page.evaluate(async (m) => chrome.runtime.sendMessage(m), msg);
  const r = reply as { ok: boolean; result?: T; error?: string };
  if (!r?.ok) throw new Error(`Extension replied with an error: ${r?.error}`);
  return r.result as T;
}

// Headless Chromium can capture a tab through Chrome's share picker, but not through tabCapture
// (it needs a real toolbar click), so most tests seed a recording and cover what's around capture:
// pairing, the MCP bridge as client "extension", sign-in, sharing and export.
test.describe('Chrome extension', () => {
  test('an agent drives the extension over MCP with no Cuecast tab open', async () => {
    test.setTimeout(120_000);
    const home = await mkdtemp(join(tmpdir(), 'cuecast-ext-home-'));
    const exportDir = await mkdtemp(join(tmpdir(), 'cuecast-ext-export-'));
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(MCP_DIR, 'node_modules/tsx/dist/cli.mjs'), join(MCP_DIR, 'src/cli.ts')],
      env: {
        ...(process.env as Record<string, string>),
        CUECAST_HOME: home,
        CUECAST_BRIDGE_PORT: String(BRIDGE_PORT),
      },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'claude-code', version: 'e2e' });
    await client.connect(transport);
    const call = async (name: string, args: Record<string, unknown> = {}) =>
      (await client.callTool({ name, arguments: args })) as ToolResult;

    const ctx = await launchWithExtension();
    try {
      const code = textOf(await call('cuecast_status')).match(/cc_pair_[A-Za-z0-9_-]+/)![0];
      const ext = await extensionPage(ctx);
      await send(ext, { target: 'offscreen', type: 'bridge.pair', code, port: BRIDGE_PORT });
      const size = 3 * 1024 * 1024 + 5;
      const { id } = await send<{ id: string }>(ext, {
        target: 'offscreen',
        type: 'e2e.seed',
        size,
        name: 'Extension clip',
      });
      // Every extension page can close; the offscreen document keeps the bridge up.
      await ext.close();

      await expect
        .poll(async () => textOf(await call('cuecast_status')))
        .toContain('Client: extension');
      const listed = await call('cuecast_list_recordings');
      expect(textOf(listed)).toContain('Extension clip');

      const exported = await call('cuecast_export_recording', { recordingId: id, path: exportDir });
      expect(exported.isError, textOf(exported)).toBeFalsy();
      const { path } = jsonOf<{ path: string }>(exported);
      expect(path).toMatch(/Extension clip\.webm$/);
      expect((await stat(path)).size).toBe(size);

      // Not signed in: share links explain what to do.
      expect(textOf(await call('cuecast_create_share_link', { recordingId: id }))).toContain(
        'signed-in account',
      );
    } finally {
      await ctx.close();
      await client.close();
    }
  });

  test('signs in, shares a recording, and a normal browser watches it', async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await launchWithExtension();
    try {
      const ext = await extensionPage(ctx);
      const { user } = await send<{ user: { email: string } }>(ext, {
        target: 'background',
        type: 'auth.testSignIn',
        email: `ext-${Date.now()}@example.com`,
      });
      expect(user.email).toMatch(/^ext-/);
      expect(
        (await send<{ user: unknown }>(ext, { target: 'background', type: 'auth.status' })).user,
      ).toBeTruthy();

      const size = 2 * 1024 * 1024 + 9;
      const { id } = await send<{ id: string }>(ext, {
        target: 'offscreen',
        type: 'e2e.seed',
        size,
        name: 'Shared from the extension',
      });
      // Bearer-token API call + WebSocket `auth` message + host by slug.
      const link = await send<{ url: string; slug: string }>(ext, {
        target: 'offscreen',
        type: 'share',
        recordingId: id,
      });
      expect(link.url).toContain(`/v/${link.slug}`);
      await ext.close();

      const viewerCtx = await browser.newContext();
      const viewer = await viewerCtx.newPage();
      await viewer.goto(`/v/${link.slug}`);
      await expect(viewer).toHaveTitle('Shared from the extension · Cuecast');
      const got = await receivedFile(viewer);
      expect(got).toMatchObject({ size, complete: true });
      await viewerCtx.close();
    } finally {
      await ctx.close();
    }
  });

  test('the microphone permission page grants the extension origin', async () => {
    const ctx = await launchWithExtension();
    try {
      const page = await ctx.newPage();
      // The fake media UI answers Chrome's prompt with "Allow".
      await page.goto(`chrome-extension://${EXT_ID}/permission.html`);
      await expect(page.getByRole('status')).toHaveText('Microphone allowed');
      const popup = await extensionPage(ctx);
      const state = await popup.evaluate(
        async () =>
          (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state,
      );
      expect(state).toBe('granted');
    } finally {
      await ctx.close();
    }
  });

  test('a small controls window opens while recording and closes after', async () => {
    const ctx = await launchWithExtension();
    try {
      const page = await extensionPage(ctx);
      const worker = ctx.serviceWorkers()[0]!;
      // Headless Chromium can't capture from an extension, so announce the recorder's state the
      // way the offscreen document does.
      const announce = (recording: 'recording' | 'idle') =>
        page.evaluate(
          (recording) =>
            chrome.runtime
              .sendMessage({
                target: 'ui',
                type: 'state',
                state: {
                  recording,
                  elapsedMs: 24_000,
                  markers: [],
                  agent: null,
                  bridge: 'unpaired',
                  hostedLinks: 0,
                },
              })
              .catch(() => {}),
          recording,
        );
      const controlsOpen = () =>
        worker.evaluate(async () =>
          (await chrome.windows.getAll({ populate: true })).some((w) =>
            w.tabs?.some((t) => t.url?.endsWith('/controls.html')),
          ),
        );
      await announce('recording');
      await expect.poll(controlsOpen).toBe(true);
      await announce('idle');
      await expect.poll(controlsOpen).toBe(false);
    } finally {
      await ctx.close();
    }
  });

  test('the icon puts a toolbar in the page; recording floats the controls', async () => {
    // Real window sizes: the floating window is resized while pointed at.
    const ctx = await launchWithExtension({ viewport: null, deviceScaleFactor: undefined });
    try {
      const ext = await extensionPage(ctx);
      const target = await ctx.newPage();
      await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
      const page = await ctx.newPage();
      // The website has a strict content security policy: the toolbar must still look right.
      await page.goto(`${test.info().project.use.baseURL}/terms`);
      const tabId = await ext.evaluate(
        async () => (await chrome.tabs.query({ url: 'http://localhost/*' }))[0]!.id!,
      );
      // Headless Chromium has no toolbar icon to click; this does what the click does.
      const clickIcon = () => send(ext, { target: 'background', type: 'e2e.toolbar', tabId });
      const state = async () =>
        (await send<{ recording: string }>(ext, { target: 'offscreen', type: 'state' })).recording;
      const controlsOpen = () =>
        ctx.pages().some((p) => p.url().endsWith('/controls.html') && !p.isClosed());
      const bar = page.getByRole('toolbar', { name: 'Cuecast' });

      await clickIcon();
      await expect(bar).toBeVisible();
      await clickIcon();
      await expect(bar).toHaveCount(0);
      await clickIcon();
      await expect(bar).toBeVisible();
      const audit = await new AxeBuilder({ page })
        .include('[data-cuecast-toolbar]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(audit.violations.map((v) => v.id)).toEqual([]);

      const library = ctx.waitForEvent('page');
      await bar.getByRole('button', { name: 'Library' }).click();
      const lib = await library;
      // The one library is the website's.
      await lib.waitForURL('**/library');
      await expect(lib.getByRole('heading', { name: 'Library' })).toBeVisible();
      await lib.close();
      await bar.getByRole('button', { name: 'Close' }).click();
      await expect(bar).toHaveCount(0);

      // Record: the controls float at once, then Chrome's picker chooses what to capture.
      await clickIcon();
      // What to record with is chosen on the toolbar and remembered.
      await bar.getByRole('button', { name: 'Choose microphone' }).click();
      await page.getByRole('menuitemradio').filter({ hasText: 'Fake' }).first().click();
      const mic = bar.getByRole('button', { name: 'Microphone', exact: true });
      await expect(mic).toHaveAttribute('aria-pressed', 'true');
      await bar.getByRole('button', { name: 'Camera', exact: true }).click();
      // You see yourself on the page before recording.
      const preview = page.getByRole('button', { name: /^Camera preview/ });
      await expect(preview).toHaveAttribute('data-picture', 'live');
      await expect(preview).toHaveAttribute('data-video', 'true');
      const picture = () =>
        preview.locator('video').evaluate((v: HTMLVideoElement) => {
          const c = document.createElement('canvas');
          c.width = c.height = 64;
          const g = c.getContext('2d')!;
          g.drawImage(v, 0, 0, 64, 64);
          const data = g.getImageData(0, 0, 64, 64).data;
          let sum = 0;
          for (let i = 0; i < data.length; i += 4) sum = (sum + data[i + 1]! * (i + 1)) % 1_000_003;
          return sum;
        });
      const first = await picture();
      // It moves.
      await expect.poll(picture).not.toBe(first);
      await bar.getByRole('button', { name: 'Camera', exact: true }).click();
      await expect(preview).toHaveCount(0);
      await bar.getByRole('button', { name: 'Camera', exact: true }).click();
      await expect(preview).toHaveAttribute('data-picture', 'live');
      await bar.getByRole('button', { name: /^Video quality/ }).click();
      const menuAudit = await new AxeBuilder({ page })
        .include('[data-cuecast-toolbar]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(menuAudit.violations.map((v) => v.id)).toEqual([]);
      await page.getByRole('menuitemradio', { name: '720p' }).click();
      await expect(bar.getByRole('button', { name: 'Video quality: 720p' })).toBeVisible();
      let floating = ctx.waitForEvent('page');
      await bar.getByRole('button', { name: 'Record' }).click();
      let pip = await floating;
      await expect(pip.getByRole('button', { name: 'Stop and save' })).toBeEnabled();
      await expect(bar).toHaveCount(0);
      // You stay on the page while recording: it lies under the circle drawn into the video.
      await expect(preview).toBeVisible();
      // The floating window grows a second row upwards when pointed at, and shrinks again.
      const bounds = () =>
        ext.evaluate(async () => {
          const win = (await chrome.windows.getAll()).find((w) => w.alwaysOnTop);
          return win ? { height: win.height!, bottom: win.top! + win.height! } : null;
        });
      await expect.poll(async () => (await bounds())?.height).toBeGreaterThan(0);
      // The tab's sound is being recorded, so nothing is warned about.
      await expect(pip.getByRole('status')).toBeEmpty();
      const closed = (await bounds())!;
      const controls = pip.getByRole('region', { name: 'Recording controls' });
      await controls.hover();
      await expect.poll(bounds).toEqual({ height: closed.height + 48, bottom: closed.bottom });
      await pip.mouse.move(-10, -10);
      await expect.poll(bounds).toEqual(closed);
      await controls.hover();
      for (const name of ['Microphone', 'Camera']) {
        const toggle = pip.getByRole('button', { name, exact: true });
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      }
      await pip.getByRole('button', { name: 'Add marker' }).click();
      await pip.getByRole('button', { name: 'Pause' }).click();
      await expect(pip.getByRole('button', { name: 'Resume' })).toBeVisible();
      expect(controlsOpen()).toBe(false);
      await pip.getByRole('button', { name: 'Resume' }).click();
      await page.waitForTimeout(1500);
      await pip.getByRole('button', { name: 'Stop and save' }).click();
      await expect.poll(() => pip.isClosed()).toBe(true);
      await expect(page.locator('[data-cuecast-toolbar]')).toHaveCount(0);
      const list = () =>
        send<{ size: number; markers: unknown[] }[]>(ext, {
          target: 'offscreen',
          type: 'site.list',
        });
      // The recorder reports idle a moment before the file is in the library.
      await expect.poll(async () => (await list()).length).toBe(1);
      const saved = await list();
      expect(saved[0]!.size).toBeGreaterThan(0);
      expect(saved[0]!.markers).toHaveLength(1);

      // Leaving the page closes its floating window; the controls window takes over.
      await clickIcon();
      floating = ctx.waitForEvent('page');
      await bar.getByRole('button', { name: 'Record' }).click();
      pip = await floating;
      await expect(pip.getByRole('button', { name: 'Stop and save' })).toBeEnabled();
      await page.goto('about:blank');
      await expect.poll(controlsOpen).toBe(true);
      expect(await state()).toBe('recording');
      await send(ext, { target: 'offscreen', type: 'rec.discard' });
      await expect.poll(controlsOpen).toBe(false);
    } finally {
      await ctx.close();
    }
  });

  test('a camera that was never allowed is left out, without asking again', async () => {
    const ctx = await launchWithExtension({ allowDevices: false });
    try {
      const ext = await extensionPage(ctx);
      const target = await ctx.newPage();
      await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
      const page = await ctx.newPage();
      await page.goto(`${test.info().project.use.baseURL}/terms`);
      const tabId = await ext.evaluate(
        async () => (await chrome.tabs.query({ url: 'http://localhost/*' }))[0]!.id!,
      );
      await send(ext, { target: 'background', type: 'e2e.toolbar', tabId });
      const bar = page.getByRole('toolbar', { name: 'Cuecast' });
      const camera = bar.getByRole('button', { name: 'Camera', exact: true });

      // Ask for the camera, then close the window without allowing it.
      const asking = ctx.waitForEvent('page');
      await camera.click();
      await (await asking).close();
      await expect(camera).toHaveAttribute('aria-pressed', 'false');

      // Record goes ahead without it.
      const windows: string[] = [];
      ctx.on('page', (p) => windows.push(p.url()));
      const floating = ctx.waitForEvent('page');
      await bar.getByRole('button', { name: 'Record' }).click();
      const pip = await floating;
      await expect
        .poll(async () => {
          const s = await send<{ recording: string; sources: { camera: boolean | null } }>(ext, {
            target: 'offscreen',
            type: 'state',
          });
          return [s.recording, s.sources.camera];
        })
        .toEqual(['recording', false]);
      expect(windows.filter((url) => url.includes('permission.html'))).toEqual([]);

      // A switch that can't do anything says why, instead of looking broken.
      const controls = pip.getByRole('region', { name: 'Recording controls' });
      const why = controls.getByRole('status');
      await controls.hover();
      // The microphone was never allowed.
      const mic = pip.getByRole('button', { name: 'Microphone', exact: true });
      await controls.hover();
      await mic.click();
      await expect(why).toContainText('hasn’t allowed the microphone');
      await expect(mic).toHaveAttribute('aria-pressed', 'false');
      expect(windows.filter((url) => url.includes('permission.html'))).toEqual([]);
      // Asking for the camera now is a reason to ask Chrome now.
      await expect(why).toBeEmpty();
      await controls.hover();
      const askedAgain = ctx.waitForEvent('page');
      await pip.getByRole('button', { name: 'Camera', exact: true }).click();
      const permission = await askedAgain;
      expect(permission.url()).toContain('permission.html?need=camera');
      await permission.close();
      await send(ext, { target: 'offscreen', type: 'rec.discard' });
    } finally {
      await ctx.close();
    }
  });

  test('sound and camera left out at the start can be added while recording', async () => {
    const ctx = await launchWithExtension();
    try {
      const ext = await extensionPage(ctx);
      await send(ext, { target: 'offscreen', type: 'prefs', set: { systemAudio: false } });
      const target = await ctx.newPage();
      await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
      const page = await ctx.newPage();
      await page.goto(`${test.info().project.use.baseURL}/terms`);
      const tabId = await ext.evaluate(
        async () => (await chrome.tabs.query({ url: 'http://localhost/*' }))[0]!.id!,
      );
      await send(ext, { target: 'background', type: 'e2e.toolbar', tabId });
      const floating = ctx.waitForEvent('page');
      await page
        .getByRole('toolbar', { name: 'Cuecast' })
        .getByRole('button', { name: 'Record' })
        .click();
      const pip = await floating;
      const sources = async () =>
        (
          await send<{ recording: string; sources: { system: boolean | null } }>(ext, {
            target: 'offscreen',
            type: 'state',
          })
        ).sources.system;
      const controls = pip.getByRole('region', { name: 'Recording controls' });
      const sound = pip.getByRole('button', { name: 'Tab and system sound' });
      await expect(pip.getByRole('button', { name: 'Stop and save' })).toBeEnabled();
      expect(await sources()).toBeNull();
      await controls.hover();
      await sound.click();
      await expect.poll(sources).toBe(true);
      await expect(sound).toHaveAttribute('aria-pressed', 'true');
      // The camera, left off at the start, joins the same way.
      const camera = pip.getByRole('button', { name: 'Camera', exact: true });
      await expect(camera).toHaveAttribute('aria-pressed', 'false');
      await controls.hover();
      await camera.click();
      await expect(camera).toHaveAttribute('aria-pressed', 'true');
      await send(ext, { target: 'offscreen', type: 'rec.discard' });
    } finally {
      await ctx.close();
    }
  });

  test('your face can be dragged on the page and in the floating controls', async () => {
    test.setTimeout(120_000);
    const ctx = await launchWithExtension({ viewport: null, deviceScaleFactor: undefined });
    try {
      const ext = await extensionPage(ctx);
      const page = await ctx.newPage();
      await page.goto(`${test.info().project.use.baseURL}/terms`);
      // The share box picks this tab by its title.
      await page.evaluate((title) => (document.title = title), CAPTURE_TARGET_TITLE);
      const tabId = await ext.evaluate(
        async () => (await chrome.tabs.query({ url: 'http://localhost/*' }))[0]!.id!,
      );
      await send(ext, { target: 'background', type: 'e2e.toolbar', tabId });
      const bar = page.getByRole('toolbar', { name: 'Cuecast' });
      await bar.getByRole('button', { name: 'Camera', exact: true }).click();
      const preview = page.getByRole('button', { name: /^Camera preview/ });
      await expect(preview).toHaveAttribute('data-picture', 'live');
      const place = async () =>
        (
          await send<{ cameraPosition: { x: number; y: number; size?: number } }>(ext, {
            target: 'offscreen',
            type: 'state',
          })
        ).cameraPosition;
      const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
      const grab = async (x: number, y: number) => {
        const box = (await preview.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 5 });
        await page.mouse.up();
      };
      // Bottom left at first. Drag it to the top right before recording.
      expect(await place()).toEqual({ x: 0, y: 1 });
      await grab(view.width - 2, 2);
      await expect.poll(place).toEqual({ x: 1, y: 0 });

      const floating = ctx.waitForEvent('page');
      await bar.getByRole('button', { name: 'Record' }).click();
      const pip = await floating;
      await expect(pip.getByRole('button', { name: 'Stop and save' })).toBeEnabled();
      await expect(preview).toHaveAttribute('data-picture', 'live');
      const face = pip.getByRole('button', { name: 'Move your camera' });
      // Seen on the page, so the floating controls stay small.
      await expect(face).toHaveCount(0);
      const bounds = () =>
        ext.evaluate(async () => {
          const win = (await chrome.windows.getAll()).find((w) => w.alwaysOnTop);
          return win ? { height: win.height!, bottom: win.top! + win.height! } : null;
        });
      await expect.poll(async () => (await bounds())?.height).toBeGreaterThan(0);
      const small = (await bounds())!;
      const onPage = (await preview.boundingBox())!;
      expect(onPage.x + onPage.width).toBeGreaterThan(view.width - 40);
      expect(onPage.y).toBeLessThan(40);
      await page.waitForTimeout(2000);
      // A recorded screen is larger than the page, so the same spot can be elsewhere in it.
      const started = await place();

      const camera = pip.getByRole('button', { name: 'Camera', exact: true });
      const controls = pip.getByRole('region', { name: 'Recording controls' });
      // On the page you started from, pointing at the window only opens the switches.
      await controls.hover();
      await expect.poll(bounds).toEqual({ height: small.height + 48, bottom: small.bottom });
      await expect(face).toHaveCount(0);
      await pip.mouse.move(-10, -10);
      await expect.poll(bounds).toEqual(small);

      // Away from it, there is also a frame: the recorded screen in small, with you on it.
      await page.evaluate(() => window.dispatchEvent(new Event('cuecast-e2e-away')));
      await expect(face).toHaveCount(0);
      const open = { height: small.height + 196, bottom: small.bottom };
      await controls.hover();
      await expect.poll(bounds).toEqual(open);
      await expect(face).toBeVisible();
      /** Something has been drawn on this canvas of the floating window. */
      const drawn = (canvas: Locator) => () =>
        canvas.evaluate((c: HTMLCanvasElement) => {
          const d = c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data;
          return d[3];
        });
      // Your face is live video, not a series of pictures.
      await expect
        .poll(() => face.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth))
        .toBeGreaterThan(0);
      const screenPicture = pip.locator('[data-camera-frame] canvas').first();
      await expect.poll(drawn(screenPicture)).toBe(255);
      // The floating window belongs to the website, whose scripts mustn't see you or your screen.
      const seen = await page.evaluate(() => {
        const api = (window as unknown as { documentPictureInPicture: { window: Window | null } })
          .documentPictureInPicture;
        return api.window?.document.querySelectorAll('canvas, video, button').length;
      });
      expect(seen).toBe(0);

      // Switching the camera off takes the frame away and leaves the switches under the pointer.
      await camera.click();
      await expect(face).toHaveCount(0);
      await expect(controls).toHaveAttribute('data-open', 'true');
      await expect.poll(bounds).toEqual({ height: small.height + 48, bottom: small.bottom });
      await camera.click();
      await expect(face).toBeVisible();
      await expect.poll(bounds).toEqual(open);

      // Words and a badge say it can be dragged.
      const hint = pip.locator('[data-drag-hint]');
      await expect(hint).toHaveText('Drag your camera');
      await expect(face.locator('[data-move-badge]')).toBeVisible();

      // Drag your face to the bottom left of the frame; the page's circle follows.
      const from = (await face.boundingBox())!;
      await pip.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await pip.mouse.down();
      await pip.mouse.move(2, 400, { steps: 5 });
      await pip.mouse.up();
      await expect.poll(place).toMatchObject({ x: 0, y: 1 });
      await expect.poll(async () => (await preview.boundingBox())!.x).toBeLessThan(40);
      // Once dragged, the words go and the badge stays.
      await expect(hint).toHaveCount(0);
      await expect(face.locator('[data-move-badge]')).toBeVisible();
      // Pointer gone: small again.
      await pip.mouse.move(-10, -10);
      await expect(face).toHaveCount(0);
      await expect.poll(bounds).toEqual(small);
      // Back on the page, no frame again.
      await page.evaluate(() => window.dispatchEvent(new Event('cuecast-e2e-back')));
      await controls.hover();
      await expect.poll(bounds).toEqual({ height: small.height + 48, bottom: small.bottom });
      await expect(face).toHaveCount(0);
      await pip.mouse.move(-10, -10);
      await expect.poll(bounds).toEqual(small);
      const ended = await place();
      await page.waitForTimeout(2000);
      await pip.getByRole('button', { name: 'Stop and save' }).click();

      // In the video the circle starts where it was put and ends where it was dragged.
      const list = () =>
        send<{ id: string; size: number; durationMs: number }[]>(ext, {
          target: 'offscreen',
          type: 'site.list',
        });
      await expect.poll(async () => (await list()).length).toBe(1);
      const [saved] = await list();
      const { data } = await send<{ data: string }>(ext, {
        target: 'offscreen',
        type: 'site.chunk',
        id: saved!.id,
        offset: 0,
        length: Math.min(saved!.size, 4 * 1024 * 1024),
      });
      // Read on the extension's own page: a website's policy may refuse to play it.
      const shots = await ext.evaluate(
        async ({ data, end, started, ended }) => {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          const video = document.createElement('video');
          video.muted = true;
          video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
          await new Promise((done) => (video.onloadeddata = done));
          const canvas = document.createElement('canvas');
          const results = [];
          for (const time of [1, end]) {
            await new Promise((done) => {
              video.onseeked = done;
              video.currentTime = time;
            });
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const g = canvas.getContext('2d')!;
            g.drawImage(video, 0, 0);
            const short = Math.min(canvas.width, canvas.height);
            const size = Math.round(short * started.size!);
            const margin = Math.round(size * 0.125);
            // The top of the white ring around the circle, for a circle starting at x, y.
            const ring = (x: number, y: number) => {
              const [r, gr, b] = g.getImageData(x + size / 2, y + 1, 1, 1).data;
              return Math.round((r! + gr! + b!) / 3);
            };
            const along = (share: number, length: number) =>
              margin + Math.round(share * (length - size - 2 * margin));
            results.push({
              atStart: ring(along(started.x, canvas.width), along(started.y, canvas.height)),
              atEnd: ring(along(ended.x, canvas.width), along(ended.y, canvas.height)),
            });
          }
          return results;
        },
        { data, end: saved!.durationMs / 1000 - 0.5, started, ended },
      );
      // Headless capture gives a green test picture: only the circle's ring is white.
      expect(started.x).toBeGreaterThan(0.9);
      expect(shots[0]!.atStart).toBeGreaterThan(200);
      expect(shots[0]!.atEnd).toBeLessThan(150);
      expect(shots[1]!.atEnd).toBeGreaterThan(200);
      expect(shots[1]!.atStart).toBeLessThan(150);
    } finally {
      await ctx.close();
    }
  });

  test('the circle keeps its size and place when recording starts', async () => {
    // A screen shaped like the test capture, which calls itself the entire screen.
    const screen = { width: 1600, height: 900 };
    const ctx = await launchWithExtension({
      viewport: null,
      deviceScaleFactor: undefined,
      args: [`--screen-info={${screen.width}x${screen.height}}`, '--window-size=1200,800'],
    });
    try {
      const ext = await extensionPage(ctx);
      // Bottom left, where it starts for a new person.
      await send(ext, {
        target: 'offscreen',
        type: 'prefs',
        set: { camera: true, cameraPosition: { x: 0, y: 1 } },
      });
      const page = await ctx.newPage();
      await page.goto(`${test.info().project.use.baseURL}/terms`);
      await page.evaluate((title) => (document.title = title), CAPTURE_TARGET_TITLE);
      const tabId = await ext.evaluate(
        async () => (await chrome.tabs.query({ url: 'http://localhost/*' }))[0]!.id!,
      );
      await send(ext, { target: 'background', type: 'e2e.toolbar', tabId });
      const preview = page.getByRole('button', { name: /^Camera preview/ });
      await expect(preview).toHaveAttribute('data-picture', 'live');
      const before = (await preview.boundingBox())!;
      const floating = ctx.waitForEvent('page');
      await page
        .getByRole('toolbar', { name: 'Cuecast' })
        .getByRole('button', { name: 'Record' })
        .click();
      const pip = await floating;
      await expect(pip.getByRole('button', { name: 'Stop and save' })).toBeEnabled();
      await page.waitForTimeout(2500);
      // On the page it hasn't moved or changed size.
      const during = (await preview.boundingBox())!;
      for (const key of ['x', 'y', 'width', 'height'] as const)
        expect(Math.abs(during[key] - before[key])).toBeLessThan(1.5);

      // And the video draws it on that very spot of the screen, at that size.
      const view = await page.evaluate(() => ({
        left: screenX + (outerWidth - innerWidth) / 2,
        top: screenY + outerHeight - innerHeight,
        screen: [window.screen.width, window.screen.height],
      }));
      expect(view.screen).toEqual([screen.width, screen.height]);
      const { cameraPosition: at } = await send<{
        cameraPosition: { x: number; y: number; size: number };
      }>(ext, { target: 'offscreen', type: 'state' });
      const size = Math.round(screen.height * at.size);
      const margin = Math.round(size * 0.125);
      const corner = (share: number, length: number) =>
        margin + share * (length - size - 2 * margin);
      expect(Math.abs(size - before.width)).toBeLessThan(before.width * 0.03);
      const middle = {
        x: corner(at.x, screen.width) + size / 2,
        y: corner(at.y, screen.height) + size / 2,
      };
      expect(Math.abs(middle.x - (view.left + before.x + before.width / 2))).toBeLessThan(4);
      expect(Math.abs(middle.y - (view.top + before.y + before.height / 2))).toBeLessThan(4);
      await send(ext, { target: 'offscreen', type: 'rec.discard' });
    } finally {
      await ctx.close();
    }
  });

  test('the website lists and plays recordings stored in the extension', async () => {
    const ctx = await launchWithExtension();
    try {
      const ext = await extensionPage(ctx);
      const size = 5 * 1024 * 1024 + 3;
      const { id } = await send<{ id: string }>(ext, {
        target: 'offscreen',
        type: 'e2e.seed',
        size,
        name: 'Made in the extension',
      });

      // Clicking it in the extension opens it on the website.
      await ext.goto(`chrome-extension://${EXT_ID}/library.html`);
      const opened = ctx.waitForEvent('page');
      await ext.getByRole('button', { name: 'Play Made in the extension' }).click();
      const web = await opened;
      await web.waitForURL(`**/library/ext/${id}`);
      await expect(web.getByRole('heading', { name: 'Made in the extension' })).toBeVisible();
      // The whole file came across from the extension.
      await expect(web.getByRole('button', { name: 'Download' })).toBeVisible({ timeout: 30_000 });

      // And the website's library lists it, in the same list as everything else.
      await web.goto('/library');
      const row = web.locator(`[data-id="${id}"]`);
      await expect(row).toHaveAttribute('data-where', 'extension');
      await expect(web.getByTestId('library').getByLabel('Recording name')).toHaveValue(
        'Made in the extension',
      );
    } finally {
      await ctx.close();
    }
  });

  test('a recording saved in the extension shows up on the website at once, and can be managed there', async () => {
    const ctx = await launchWithExtension();
    try {
      const web = await ctx.newPage();
      await web.goto('/library');
      await expect(web.getByText('No recordings yet')).toBeVisible();
      const ext = await extensionPage(ctx);
      // Saved while the library page is open: no reload.
      const { id } = await send<{ id: string }>(ext, {
        target: 'offscreen',
        type: 'e2e.seed',
        size: 4096,
        name: 'Just recorded',
      });
      const row = web.locator(`[data-id="${id}"]`);
      await expect(row).toHaveAttribute('data-where', 'extension');
      await expect(row).toContainText('In the Chrome extension');

      // Renamed on the website, it is renamed in the extension.
      const name = row.getByLabel('Recording name');
      await name.fill('Renamed on the website');
      await name.blur();
      await expect
        .poll(async () =>
          (await send<{ name: string }[]>(ext, { target: 'offscreen', type: 'site.list' })).map(
            (r) => r.name,
          ),
        )
        .toEqual(['Renamed on the website']);

      // Deleted on the website, it is gone from the extension.
      web.once('dialog', (d) => void d.accept());
      // The newest row starts open.
      const more = web.getByRole('button', { name: 'More for Renamed on the website' });
      if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
      await row.getByRole('button', { name: 'Delete' }).click();
      await expect(row).toHaveCount(0);
      expect(await send<unknown[]>(ext, { target: 'offscreen', type: 'site.list' })).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test('another browser gets a recording straight from the extension', async ({ browser }) => {
    test.setTimeout(150_000);
    const ctx = await launchWithExtension();
    try {
      const email = `ext-sync-${Date.now()}@example.com`;
      const ext = await extensionPage(ctx);
      await send(ext, { target: 'background', type: 'auth.testSignIn', email });
      await expect
        .poll(
          async () =>
            (
              await send<{ signedIn: boolean }>(ext, {
                target: 'offscreen',
                type: 'records.status',
              })
            ).signedIn,
        )
        .toBe(true);
      // Recordings made from now on are added by themselves.
      await ext.waitForFunction(() => !!localStorage.getItem('cuecast:sync'));
      const size = 2 * 1024 * 1024 + 11;
      const { id } = await send<{ id: string }>(ext, {
        target: 'offscreen',
        type: 'e2e.seed',
        size,
        name: 'Made in the extension',
      });
      const bytes = Buffer.alloc(size);
      for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
      const sha = createHash('sha256').update(bytes).digest('hex');

      const other = await browser.newContext();
      const b = await other.newPage();
      await signIn(b, email);
      // The extension tells the account a moment after saving.
      await expect
        .poll(async () =>
          (
            (await (await b.request.get('/api/recordings')).json()) as {
              recordings: { id: string }[];
            }
          ).recordings.some((r) => r.id === id),
        )
        .toBe(true);
      await b.goto('/library');
      const row = b.locator(`[data-id="${id}"]`);
      await expect(row).toHaveAttribute('data-where', 'elsewhere', { timeout: 30_000 });
      await expect(row).toContainText('In the extension on another device');
      await row.getByRole('button', { name: 'Get video' }).click();
      await expect(row).toHaveAttribute('data-where', 'here', { timeout: 90_000 });
      await b.waitForFunction(() => !!window.__cuecast);
      expect(await b.evaluate((i) => window.__cuecast!.digest(i), id)).toBe(sha);
      await other.close();
    } finally {
      await ctx.close();
    }
  });

  test('popup and library pass the accessibility audit', async () => {
    const ctx = await launchWithExtension();
    try {
      const popup = await extensionPage(ctx);
      await send(popup, { target: 'offscreen', type: 'e2e.seed', size: 4096, name: 'Audit clip' });
      for (const [path, ready] of [
        ['popup.html', 'Record the next demo.'],
        ['library.html', 'Recordings in the extension'],
      ] as const) {
        const page = await ctx.newPage();
        await page.goto(`chrome-extension://${EXT_ID}/${path}`);
        await expect(page.getByText(ready).first()).toBeVisible();
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
          await page.waitForTimeout(300);
          const result = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze();
          expect(
            result.violations.map(
              (v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 100)).join(' | ')}`,
            ),
            `${path} [${scheme}]`,
          ).toEqual([]);
        }
      }
    } finally {
      await ctx.close();
    }
  });
});
