import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { CAPTURE_TARGET_TITLE } from '../playwright.config';
import { receivedFile } from './helpers';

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
  ...opts
}: {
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
      await expect(lib.getByText('Pair with an AI agent')).toBeVisible();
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
      const preview = page.getByRole('img', { name: 'Camera preview' });
      await expect(preview).toHaveAttribute('data-picture', 'live');
      const picture = () =>
        preview.locator('canvas').evaluate((c: HTMLCanvasElement) => {
          const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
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
      // Recording draws the camera into the video, so the page's preview goes.
      await expect(preview).toHaveCount(0);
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

      // And the website's library lists it.
      await web.goto('/library');
      const list = web.getByTestId('extension-recordings');
      await expect(list.getByText('Made in the extension')).toBeVisible();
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
