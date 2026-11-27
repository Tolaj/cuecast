import { expect, test } from '@playwright/test';
import { expectViewerState, openSender, receivedFile, seedAndShare } from './helpers';

// Required test 2 (sign-in is stubbed in Phase 2; Phase 1 shares signed out like Beam).
test('viewer in another browser context receives a byte-identical file', async ({ browser }) => {
  const sender = await openSender(browser);
  const { slug, sha256 } = await seedAndShare(sender, 3 * 1024 * 1024 + 17, 'Byte check');

  const viewerCtx = await browser.newContext();
  const viewer = await viewerCtx.newPage();
  await viewer.goto(`/v/${slug}`);

  const got = await receivedFile(viewer);
  expect(got).toMatchObject({ sha256, size: 3 * 1024 * 1024 + 17, complete: true });
  await expectViewerState(viewer, 'ready');
  await expect(viewer.getByRole('heading', { name: 'Byte check' })).toBeVisible();
  await expect(viewer.getByRole('link', { name: /Download/ })).toBeVisible();

  await viewerCtx.close();
  await sender.context().close();
});

// Required test 3.
test('a 40 MB transfer completes and sizes match', async ({ browser }) => {
  test.setTimeout(180_000);
  const size = 40 * 1024 * 1024;
  const sender = await openSender(browser);
  const { slug, sha256 } = await seedAndShare(sender, size, 'Forty megabytes');

  const viewerCtx = await browser.newContext();
  const viewer = await viewerCtx.newPage();
  await viewer.goto(`/v/${slug}`);

  const got = await receivedFile(viewer, 150_000);
  expect(got.size).toBe(size);
  expect(got.expected).toBe(size);
  expect(got.sha256).toBe(sha256);

  await viewerCtx.close();
  await sender.context().close();
});

// Required test 4.
test('viewer sees offline, then connects on its own when the sender comes online', async ({
  browser,
}) => {
  const sender = await openSender(browser);
  const { id, slug, sha256 } = await seedAndShare(sender, 256 * 1024, 'Comes online later');

  // Take the link offline.
  await sender.getByRole('button', { name: 'Stop sharing' }).click();

  const viewerCtx = await browser.newContext();
  const viewer = await viewerCtx.newPage();
  await viewer.goto(`/v/${slug}`);
  await expectViewerState(viewer, 'offline');
  await expect(viewer.getByRole('heading', { name: 'Waiting for the sender' })).toBeVisible();
  await expect(viewer.getByText(/Checking again in \d s/)).toBeVisible();

  // Sender comes back. The viewer retries every 5 s and should pick it up without a reload.
  await sender.evaluate((rid) => window.__cuecast!.share(rid), id);
  const got = await receivedFile(viewer, 20_000);
  expect(got.sha256).toBe(sha256);
  await expectViewerState(viewer, 'ready');

  await viewerCtx.close();
  await sender.context().close();
});

test('an unknown link waits as offline rather than erroring', async ({ page }) => {
  await page.goto('/v/AAAAAAAAAAAAAAAAAAAAAA');
  await expectViewerState(page, 'offline');
});

test('a malformed slug is a 404', async ({ page }) => {
  const res = await page.goto('/v/bad');
  expect(res?.status()).toBe(404);
});
