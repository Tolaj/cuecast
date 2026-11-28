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
