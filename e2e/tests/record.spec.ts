import { expect, test } from '@playwright/test';
import { CAPTURE_TARGET_TITLE } from '../playwright.config';

// Required test 1: record signed out, saved to the library, plays back with a correct duration.
test('records a tab signed out and plays it back from the library', async ({ browser }) => {
  const ctx = await browser.newContext();

  // The tab Chromium auto-selects in the share picker.
  const target = await ctx.newPage();
  await target.setContent(
    `<title>${CAPTURE_TARGET_TITLE}</title><body style="background:linear-gradient(90deg,#f60,#06f)"><h1>Capture me</h1></body>`,
  );

  const app = await ctx.newPage();
  await app.goto('/library');
  await expect(app.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();

  await app.getByRole('button', { name: 'Start recording' }).click();
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();

  await app.waitForTimeout(1200);
  await app.getByRole('button', { name: /Add marker/ }).click();
  await app.waitForTimeout(2000);
  await app.getByRole('button', { name: 'Stop and save' }).click();

  const card = app.getByTestId('recording-card').first();
  await expect(card).toBeVisible();
  await expect(app.getByText('Saved in this browser.', { exact: true })).toBeVisible();
  // Timer said ~3 s; the card shows the stored duration.
  await expect(card.getByText(/^0:0[2-4]$/)).toBeVisible();
  // One marker was saved with the recording.
  await expect(card.getByLabel(/^Play /)).toHaveAttribute('aria-label', /, 1 marker$/);

  await card.getByLabel(/^Play /).click();
  const video = app.getByTestId('player');
  await expect(video).toBeVisible();
  // fixDuration resolves MediaRecorder's missing duration header into a finite value.
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.duration), { timeout: 15_000 })
    .toBeGreaterThan(2);
  const duration = await video.evaluate((v: HTMLVideoElement) => v.duration);
  expect(duration).toBeLessThan(6);
  await expect(app.getByRole('heading', { name: 'Chapters' })).toBeVisible();

  await ctx.close();
});

test('a recording can be discarded, and nothing is saved or offered for recovery', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const target = await ctx.newPage();
  await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
  const app = await ctx.newPage();
  await app.goto('/library');
  await app.getByRole('button', { name: 'Start recording' }).click();
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();
  await app.waitForTimeout(1500);
  await app.getByRole('button', { name: 'Pause' }).click();
  await expect(app.getByText('Paused', { exact: true }).first()).toBeVisible();

  app.once('dialog', (d) => void d.accept());
  await app.getByRole('button', { name: 'Discard' }).click();
  await expect(app.getByText('Recording discarded.')).toBeVisible();
  await expect(app.getByRole('button', { name: 'Start recording' })).toBeVisible();
  await expect(app.getByTestId('recording-card')).toHaveCount(0);

  await app.reload();
  await expect(app.getByText(/No recordings yet/)).toBeVisible();
  await expect(app.getByText(/recover/i)).toHaveCount(0);
  await ctx.close();
});

test('recording controls follow you to other pages', async ({ browser }) => {
  const ctx = await browser.newContext();
  const target = await ctx.newPage();
  await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
  const app = await ctx.newPage();
  await app.goto('/library');
  await app.getByRole('button', { name: 'Start recording' }).click();
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();
  const mini = app.getByRole('region', { name: 'Recording controls' });
  // The library has the full recorder, so the mini one stays away there.
  await expect(mini).toHaveCount(0);

  await app.getByRole('link', { name: 'Settings' }).click();
  await expect(mini).toBeVisible();
  // Closed until pointed at.
  await expect(mini).toHaveAttribute('data-open', 'false');
  await mini.hover();
  await expect(mini).toHaveAttribute('data-open', 'true');
  await expect(mini.getByRole('link', { name: 'Open the library' })).toBeVisible();
  await mini.getByRole('button', { name: 'Add marker' }).click();
  await mini.getByRole('button', { name: 'Pause' }).click();
  await expect(mini.getByRole('button', { name: 'Resume' })).toBeVisible();
  await mini.getByRole('button', { name: 'Stop and save' }).click();
  await expect(app.getByText('Saved in this browser.', { exact: true })).toBeVisible();
  await expect(mini).toHaveCount(0);
  await ctx.close();
});

test('starting a recording floats the controls above other windows', async ({ browser }) => {
  const ctx = await browser.newContext();
  const target = await ctx.newPage();
  await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
  const app = await ctx.newPage();
  await app.goto('/library');
  // The fake microphone beeps, so the sound indicator has something to show.
  await app.getByRole('button', { name: /^Mic / }).click();
  await app.getByRole('menuitemradio').filter({ hasText: 'Fake' }).first().click();
  await expect(app.getByRole('button', { name: /^Mic .*Fake/ })).toBeVisible();
  const opened = ctx.waitForEvent('page');
  await app.getByRole('button', { name: 'Start recording' }).click();
  const pip = await opened;
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();
  await expect(pip.getByRole('button', { name: 'Stop and save' })).toBeEnabled();
  const loudest = () =>
    pip
      .locator('[data-wave] > span')
      .evaluateAll((bars) => Math.max(...bars.map((b) => b.getBoundingClientRect().height)));
  await expect.poll(loudest).toBeGreaterThan(4);
  await expect(app.getByRole('button', { name: 'Stop floating' })).toBeVisible();
  // This window can't be resized by pointing at it, so it shows both rows from the start.
  const mic = pip.getByRole('button', { name: 'Microphone', exact: true });
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  const sound = pip.getByRole('button', { name: 'Tab and system sound' });
  await mic.click();
  await sound.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  // With both muted, the indicator falls silent.
  await expect.poll(loudest, { timeout: 15_000 }).toBeLessThan(4);
  await mic.click();
  await expect.poll(loudest).toBeGreaterThan(4);
  await pip.getByRole('button', { name: 'Stop and save' }).click();
  await expect(app.getByText('Saved in this browser.', { exact: true })).toBeVisible();
  await expect.poll(() => pip.isClosed()).toBe(true);
});

test('records at the chosen quality, with the camera drawn in a corner', async ({ browser }) => {
  // Bigger than 720p, so the limit has something to do.
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const target = await ctx.newPage();
  await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
  const app = await ctx.newPage();
  await app.goto('/library');
  await app.getByRole('button', { name: /^Quality/ }).click();
  await app.getByRole('menuitemradio', { name: '720p' }).click();
  await app.getByRole('switch', { name: 'Camera' }).click();
  // Switching the camera on shows it before recording.
  const bubble = app.getByLabel('Your camera', { exact: true });
  const preview = bubble.locator('video');
  await expect(bubble).toBeVisible();
  await expect
    .poll(() => preview.evaluate((v: HTMLVideoElement) => v.videoWidth))
    .toBeGreaterThan(0);
  // The choices are remembered.
  await app.reload();
  await expect(app.getByRole('button', { name: 'Quality 720p' })).toBeVisible();
  await expect(app.getByRole('switch', { name: 'Camera' })).toBeChecked();

  const before = (await bubble.boundingBox())!.width;
  await app.getByRole('button', { name: 'Start recording' }).click();
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();
  // The camera circle stays on this page, under the one the recording draws.
  const onPage = app.getByLabel('Your camera', { exact: true });
  await expect(onPage).toBeVisible();
  // The same size as before recording: no larger when it starts.
  await expect
    .poll(async () => Math.abs((await onPage.boundingBox())!.width - before))
    .toBeLessThan(3);
  await expect
    .poll(() => onPage.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth))
    .toBeGreaterThan(0);
  // The live preview is drawn small and not every frame.
  await expect
    .poll(() =>
      app
        .getByLabel('Live preview of what is being recorded')
        .evaluate((c: HTMLCanvasElement) => c.width),
    )
    .toBe(640);
  // The camera can leave and come back while recording.
  await app.getByRole('button', { name: 'Turn camera off' }).click();
  await app.getByRole('button', { name: 'Turn camera on' }).click();
  await expect(app.getByRole('button', { name: 'Turn camera off' })).toBeVisible();
  await app.waitForTimeout(3000);
  await app.getByRole('button', { name: 'Stop and save' }).click();
  await expect(app.getByText('Saved in this browser.', { exact: true })).toBeVisible();

  await app
    .getByRole('link', { name: /^Play Recording / })
    .first()
    .click();
  const video = app.locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  // Seeking works once the player knows the length.
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => Number.isFinite(v.duration)))
    .toBe(true);
  const picture = await video.evaluate(async (v: HTMLVideoElement) => {
    await new Promise<void>((done) => {
      v.onseeked = () => done();
      // A seek that lands where the video already is can say nothing; don't wait forever.
      setTimeout(done, 3000);
      v.currentTime = 2;
    });
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const g = canvas.getContext('2d')!;
    g.drawImage(v, 0, 0);
    const brightness = (x: number, y: number) => {
      const [r, gr, b] = g.getImageData(x, y, 1, 1).data;
      return (r! + gr! + b!) / 3;
    };
    const short = Math.min(v.videoWidth, v.videoHeight);
    const middle = Math.round(short * (0.03 + 0.12));
    return {
      width: v.videoWidth,
      height: v.videoHeight,
      // The centre of the camera circle, and the same spot on the other side of the white page.
      circle: brightness(middle, v.videoHeight - middle),
      page: brightness(v.videoWidth - middle, v.videoHeight - middle),
    };
  });
  expect(picture.height).toBeLessThanOrEqual(720);
  expect(picture.width).toBeLessThanOrEqual(1280);
  expect(picture.page).toBeGreaterThan(230);
  expect(picture.circle).toBeLessThan(215);
  await ctx.close();
});

test('sound left out at the start can be added from the floating controls', async ({ browser }) => {
  const ctx = await browser.newContext();
  const target = await ctx.newPage();
  await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
  const app = await ctx.newPage();
  // Notes what each share box is asked to show, and passes the recording off as an entire screen.
  await app.addInitScript(() => {
    const asked: unknown[] = [];
    Object.assign(window, { asked });
    const real = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getDisplayMedia = async (options) => {
      asked.push((options?.video as MediaTrackConstraints | undefined)?.displaySurface ?? null);
      const stream = await real(options);
      const video = stream.getVideoTracks()[0]!;
      const settings = video.getSettings.bind(video);
      video.getSettings = () => ({ ...settings(), displaySurface: 'monitor' });
      return stream;
    };
  });
  await app.goto('/library');
  await app
    .getByRole('button', { name: /^Record/ })
    .filter({ hasText: 'Tab' })
    .click();
  await app.getByRole('menuitemradio', { name: 'Screen' }).click();
  await app.getByRole('switch', { name: 'Tab and system audio' }).click();
  const opened = ctx.waitForEvent('page');
  await app.getByRole('button', { name: 'Start recording' }).click();
  const pip = await opened;
  const sound = pip.getByRole('button', { name: 'Tab and system sound' });
  await expect(sound).toBeEnabled();
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  const loudest = () =>
    pip
      .locator('[data-wave] > span')
      .evaluateAll((bars) => Math.max(...bars.map((b) => b.getBoundingClientRect().height)));
  // The share box opens again, and what it gives is heard.
  await sound.click();
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(loudest).toBeGreaterThan(4);
  // It opened on the entire screen, like the recording, not on Chrome's tab list.
  expect(await app.evaluate(() => (window as unknown as { asked: unknown[] }).asked)).toEqual([
    'monitor',
    'monitor',
  ]);
  await pip.getByRole('button', { name: 'Stop and save' }).click();
  await expect(app.getByText('Saved in this browser.', { exact: true })).toBeVisible();
  await ctx.close();
});

test('a camera left off at the start can join the recording', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const target = await ctx.newPage();
  await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
  const app = await ctx.newPage();
  await app.goto('/library');
  await app.getByRole('button', { name: 'Start recording' }).click();
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();
  await app.waitForTimeout(2500);
  await app.getByRole('button', { name: 'Turn camera on' }).click();
  await expect(app.getByRole('button', { name: 'Turn camera off' })).toBeVisible();
  await app.waitForTimeout(3000);
  await app.getByRole('button', { name: 'Stop and save' }).click();
  await expect(app.getByText('Saved in this browser.', { exact: true })).toBeVisible();

  await app
    .getByRole('link', { name: /^Play Recording / })
    .first()
    .click();
  const video = app.locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  // Seeking works once the player knows the length.
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => Number.isFinite(v.duration)))
    .toBe(true);
  // Where the circle goes: white page before the camera joined, the camera after.
  const [before, after] = await video.evaluate(async (v: HTMLVideoElement) => {
    const canvas = document.createElement('canvas');
    const at = async (time: number) => {
      await new Promise<void>((done) => {
        v.onseeked = () => done();
        // A seek that lands where the video already is can say nothing; don't wait forever.
        setTimeout(done, 3000);
        v.currentTime = time;
      });
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const g = canvas.getContext('2d')!;
      g.drawImage(v, 0, 0);
      const middle = Math.round(Math.min(canvas.width, canvas.height) * 0.15);
      const [r, gr, b] = g.getImageData(middle, canvas.height - middle, 1, 1).data;
      return (r! + gr! + b!) / 3;
    };
    return [await at(1), await at(4.5)];
  });
  expect(before).toBeGreaterThan(230);
  expect(after).toBeLessThan(215);
  await ctx.close();
});

test('the camera can be dragged on the page and in the floating window', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const target = await ctx.newPage();
  await target.setContent(`<title>${CAPTURE_TARGET_TITLE}</title><h1>Capture me</h1>`);
  const app = await ctx.newPage();
  await app.goto('/library');
  await app.getByRole('switch', { name: 'Camera' }).click();
  await expect(app.getByRole('switch', { name: 'Camera' })).toBeChecked();
  const saved = () =>
    app.evaluate(
      () =>
        (JSON.parse(localStorage.getItem('cuecast:rec-prefs')!) as { cameraPosition: object })
          .cameraPosition,
    );

  // Before recording, the circle that floats over the page is what moves.
  const handle = app.getByLabel('Your camera', { exact: true });
  await expect(handle).toBeVisible();
  const from = (await handle.boundingBox())!;
  await app.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await app.mouse.down();
  await app.mouse.move(1280, 0, { steps: 5 });
  await app.mouse.up();
  await expect.poll(saved).toEqual({ x: 1, y: 0 });
  const moved = (await handle.boundingBox())!;
  expect(moved.x).toBeGreaterThan(640);
  expect(moved.y).toBeLessThan(360);

  const floating = ctx.waitForEvent('page');
  await app.getByRole('button', { name: 'Start recording' }).click();
  const pip = await floating;
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();
  // While recording, the live preview only shows; the circle on the page stays and moves.
  await expect(app.getByRole('button', { name: 'Move your camera' })).toHaveCount(0);
  await expect(handle).toBeVisible();
  await app.waitForTimeout(2500);

  // In the floating window, "Move camera" opens the frame, and a second click closes it. It only
  // shows away from the tab that is recording, which shows the camera itself.
  // A headless window reports a made-up height until it is first resized, so changes are compared.
  const height = () => pip.evaluate(() => outerHeight);
  const first = await height();
  const move = pip.getByRole('button', { name: 'Move camera', exact: true });
  const face = pip.getByRole('button', { name: 'Move your camera' });
  await expect(move).toHaveCount(0);
  await app.evaluate(() => {
    // Headless browsers show every tab as in front, so say this one has lost focus.
    document.hasFocus = () => false;
    window.dispatchEvent(new Event('blur'));
  });
  await expect(move).toBeVisible();
  await expect(face).toHaveCount(0);
  await move.click();
  await expect.poll(height).not.toBe(first);
  await expect(face).toBeVisible();
  for (const video of await pip.locator('[data-camera-frame] video').all())
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth))
      .toBeGreaterThan(0);
  const tall = await height();
  const grab = (await face.boundingBox())!;
  await pip.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
  await pip.mouse.down();
  await pip.mouse.move(0, grab.y + 400, { steps: 5 });
  await pip.mouse.up();
  // Kept as a place on the page, so allow for rounding.
  await expect
    .poll(async () => {
      const at = (await saved()) as { x: number; y: number };
      return `${at.x.toFixed(1)},${at.y.toFixed(1)}`;
    })
    .toBe('0.0,1.0');
  await move.click();
  await expect.poll(height).toBe(tall - 148);
  await expect(face).toHaveCount(0);

  // Switching the camera off takes the frame away with it.
  await move.click();
  await expect.poll(height).toBe(tall);
  await pip.getByRole('button', { name: 'Camera', exact: true }).click();
  await expect.poll(height).toBe(tall - 148);
  await expect(move).toHaveCount(0);
  await pip.getByRole('button', { name: 'Camera', exact: true }).click();
  // Switching the camera on brings its tab forward, as Chrome may need to ask there.
  await app.evaluate(() => {
    // Headless browsers show every tab as in front, so say this one has lost focus.
    document.hasFocus = () => false;
    window.dispatchEvent(new Event('blur'));
  });
  await expect(move).toBeVisible();

  await app.bringToFront();
  await app.waitForTimeout(2500);
  await app.getByRole('button', { name: 'Stop and save' }).click();
  await expect(app.getByText('Saved in this browser.', { exact: true })).toBeVisible();
  await app
    .getByRole('link', { name: /^Play Recording / })
    .first()
    .click();
  const video = app.locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  // Seeking works once the player knows the length.
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => Number.isFinite(v.duration)))
    .toBe(true);
  // The camera (a green test picture) was top right at first and bottom left at the end.
  const [early, late] = await video.evaluate(async (v: HTMLVideoElement) => {
    const canvas = document.createElement('canvas');
    const at = async (time: number) => {
      await new Promise<void>((done) => {
        v.onseeked = () => done();
        // A seek that lands where the video already is can say nothing; don't wait forever.
        setTimeout(done, 3000);
        v.currentTime = time;
      });
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const g = canvas.getContext('2d')!;
      g.drawImage(v, 0, 0);
      const middle = Math.round(Math.min(canvas.width, canvas.height) * 0.15);
      const green = (x: number, y: number) => {
        const [r, gr] = g.getImageData(x, y, 1, 1).data;
        return gr! - r! > 60;
      };
      return {
        topRight: green(canvas.width - middle, middle),
        bottomLeft: green(middle, canvas.height - middle),
      };
    };
    return [await at(2), await at(v.duration - 0.5)];
  });
  expect(early).toEqual({ topRight: true, bottomLeft: false });
  expect(late).toEqual({ topRight: false, bottomLeft: true });
  await ctx.close();
});
