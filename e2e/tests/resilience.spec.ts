import { expect, test, type Page } from '@playwright/test';
import { CAPTURE_TARGET_TITLE } from '../playwright.config';
import { openViewer, receivedFile, seedAndShare, signIn } from './helpers';

declare global {
  interface Window {
    __cuecastProgress?: number;
  }
}

type ReceivedWithMeta = { sha256: string; size: number; progressive: boolean; resumedFrom: number };

async function openCaptureTarget(page: Page) {
  await page.setContent(
    `<title>${CAPTURE_TARGET_TITLE}</title><body style="background:linear-gradient(90deg,#f60,#06f)"><h1>Capture me</h1></body>`,
  );
}

/** Records ~3 s of the capture target through the real UI and returns the recording id. */
async function recordClip(app: Page): Promise<string> {
  await app.getByRole('button', { name: 'Start recording' }).click();
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();
  await app.waitForTimeout(1200);
  await app.getByRole('button', { name: /Add marker/ }).click();
  await app.waitForTimeout(1800);
  await app.getByRole('button', { name: 'Stop and save' }).click();
  await expect(app.getByTestId('recording-card').first()).toBeVisible();
  const ids = await app.evaluate(() =>
    (window.__cuecast as unknown as { ids(): Promise<string[]> }).ids(),
  );
  return ids[0]!;
}

test('a real recording starts playing while it is still downloading (MSE)', async ({ browser }) => {
  const ctx = await browser.newContext();
  await openCaptureTarget(await ctx.newPage());
  const app = await ctx.newPage();
  await signIn(app);
  await app.goto('/library');
  await app.waitForFunction(() => !!window.__cuecast);
  const id = await recordClip(app);
  const slug = await app.evaluate((rid) => window.__cuecast!.share(rid), id);
  await app.waitForFunction((s) => window.__cuecast!.hosted(s), slug);

  const viewer = await openViewer(browser, slug);
  const got = (await receivedFile(viewer)) as unknown as ReceivedWithMeta;
  expect(got.progressive).toBe(true);
  const video = viewer.getByTestId('player');
  await expect(video).toHaveAttribute('data-streaming', 'true');
  // MediaSource reports the real duration because the sender told it up front.
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration)).toBeGreaterThan(2);
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(1);
  await expect(viewer.getByRole('heading', { name: 'Chapters' })).toBeVisible();

  await viewer.context().close();
  await ctx.close();
});

test('a dropped transfer resumes where it stopped when the sender comes back', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const sender = await ctx.newPage();
  await signIn(sender);
  await sender.goto('/library');
  await sender.waitForFunction(() => !!window.__cuecast);
  const size = 120 * 1024 * 1024;
  const { slug, sha256 } = await seedAndShare(sender, size, 'Resume me');

  const viewer = await openViewer(browser, slug);
  // Let part of it arrive, then close the sender's tab mid-transfer.
  await viewer.waitForFunction(() => (window.__cuecastProgress ?? 0) > 4 * 1024 * 1024, undefined, {
    polling: 20,
  });
  await sender.close();
  const had = await viewer.evaluate(() => window.__cuecastProgress ?? 0);
  expect(had).toBeLessThan(size);

  // Reopening Cuecast in the same browser hosts the link again ("keep sharing").
  const again = await ctx.newPage();
  await again.goto('/library');

  const got = (await receivedFile(viewer, 150_000)) as unknown as ReceivedWithMeta;
  expect(got.sha256).toBe(sha256);
  expect(got.size).toBe(size);
  expect(got.resumedFrom).toBeGreaterThan(0);

  await viewer.context().close();
  await ctx.close();
});

test('a recording interrupted by a closed tab can be recovered', async ({ browser }) => {
  const ctx = await browser.newContext();
  await openCaptureTarget(await ctx.newPage());
  const app = await ctx.newPage();
  await app.goto('/library');
  await app.getByRole('button', { name: 'Start recording' }).click();
  await expect(app.getByText('Recording', { exact: true })).toBeVisible();
  await app.waitForTimeout(1500);
  await app.getByRole('button', { name: /Add marker/ }).click();
  await app.waitForTimeout(2500);
  // The tab goes away without "Stop and save".
  await app.close();

  const next = await ctx.newPage();
  await next.goto('/library');
  const notice = next.getByTestId('recovery-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('We found an unfinished recording');
  await notice.getByRole('button', { name: 'Save to library' }).click();

  const card = next.getByTestId('recording-card').first();
  await expect(card.getByLabel('Recording name')).toHaveValue(/\(recovered\)$/);
  await expect(card.getByText(/^0:0[2-5]$/)).toBeVisible();
  await expect(notice).toBeHidden();

  // It plays back.
  await card.getByLabel(/^Play /).click();
  await expect
    .poll(() => next.getByTestId('player').evaluate((v: HTMLVideoElement) => v.duration), {
      timeout: 15_000,
    })
    .toBeGreaterThan(1);
  await ctx.close();
});
