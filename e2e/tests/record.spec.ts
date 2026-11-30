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
  await expect(app.getByRole('heading', { name: 'Record the next demo.' })).toBeVisible();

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
  await app.getByRole('switch', { name: 'Microphone' }).click();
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
  // The buttons move as the widget opens, so point at it before aiming at one.
  const controls = pip.getByRole('region', { name: 'Recording controls' });
  await controls.hover();
  await expect(controls).toHaveAttribute('data-open', 'true');
  await pip.getByRole('button', { name: 'Stop and save' }).click();
  await expect(app.getByText('Saved in this browser.', { exact: true })).toBeVisible();
  await expect.poll(() => pip.isClosed()).toBe(true);
});
