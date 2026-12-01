import { expect, test } from '@playwright/test';
import {
  expectViewerState,
  linkFromApi,
  openSender,
  openViewer,
  receivedFile,
  seedAndShare,
} from './helpers';

// Required test 2: stubbed Google login, viewer in a second context gets a byte-identical file.
test('viewer in another browser context receives a byte-identical file', async ({ browser }) => {
  const sender = await openSender(browser);
  const size = 3 * 1024 * 1024 + 17;
  const { slug, sha256 } = await seedAndShare(sender, size, 'Byte check');

  const viewer = await openViewer(browser, slug);
  // Server-rendered before any connection: title and Open Graph tags come from the link metadata.
  await expect(viewer).toHaveTitle('Byte check · Cuecast');
  await expect(viewer.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    'Byte check',
  );

  const got = await receivedFile(viewer);
  expect(got).toMatchObject({ sha256, size, complete: true });
  await expectViewerState(viewer, 'ready');
  await expect(viewer.getByRole('heading', { name: 'Byte check' })).toBeVisible();
  await expect(viewer.getByRole('link', { name: /Download/ })).toBeVisible();

  // The sender reports delivery; the library shows the link online with one view.
  await expect.poll(async () => (await linkFromApi(sender, slug))?.viewCount).toBe(1);
  await sender.goto('/library');
  const row = sender.locator(`[data-slug="${slug}"]`);
  await expect(row.getByText('Online')).toBeVisible();
  await expect(row.getByText('1 view', { exact: true })).toBeVisible();

  await viewer.context().close();
  await sender.context().close();
});

// Required test 3.
test('a 40 MB transfer completes and sizes match', async ({ browser }) => {
  test.setTimeout(180_000);
  const size = 40 * 1024 * 1024;
  const sender = await openSender(browser);
  const { slug, sha256 } = await seedAndShare(sender, size, 'Forty megabytes');

  const viewer = await openViewer(browser, slug);
  const got = await receivedFile(viewer, 150_000);
  expect(got.size).toBe(size);
  expect(got.expected).toBe(size);
  expect(got.sha256).toBe(sha256);

  await viewer.context().close();
  await sender.context().close();
});

// Required test 4.
test('viewer sees offline, then connects on its own when the sender comes online', async ({
  browser,
}) => {
  const sender = await openSender(browser);
  const { id, slug, sha256 } = await seedAndShare(sender, 256 * 1024, 'Comes online later');

  // Turn "keep sharing" off: the link stays valid but nobody is hosting it.
  const more = sender.getByRole('button', { name: 'More for Comes online later' });
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  await sender.getByRole('switch', { name: 'Keep sharing: Comes online later' }).click();
  await expect.poll(async () => (await linkFromApi(sender, slug))?.online).toBe(false);

  const viewer = await openViewer(browser, slug);
  await expectViewerState(viewer, 'offline');
  await expect(viewer.getByRole('heading', { name: 'Waiting for the sender' })).toBeVisible();

  // Sharing again reuses the same link. The viewer's request is still waiting on the server, and
  // the sender picks it up from its inbox as soon as it starts.
  const again = await sender.evaluate((rid) => window.__cuecast!.share(rid), id);
  expect(again).toBe(slug);
  const got = await receivedFile(viewer, 20_000);
  expect(got.sha256).toBe(sha256);
  await expectViewerState(viewer, 'ready');

  await viewer.context().close();
  await sender.context().close();
});

// Required test 5.
test('a revoked link shows "revoked" to new viewers', async ({ browser }) => {
  const sender = await openSender(browser);
  const { slug } = await seedAndShare(sender, 64 * 1024, 'Soon revoked');

  const before = await openViewer(browser, slug);
  await receivedFile(before);

  // Revoke from the library, as a person would.
  await sender.goto('/library');
  const row = sender.locator(`[data-slug="${slug}"]`);
  sender.once('dialog', (d) => void d.accept());
  const more = row.getByRole('button', { name: /^More for/ });
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  await row.getByRole('button', { name: 'Revoke link' }).click();
  await expect(row.getByText('Revoked', { exact: true })).toBeVisible();

  const after = await openViewer(browser, slug);
  await expect(after.getByRole('heading', { name: 'This link was turned off' })).toBeVisible();
  await expectViewerState(after, 'refused');

  for (const p of [before, after, sender]) await p.context().close();
});

test('sharing while signed out asks to sign in first', async ({ browser }) => {
  const page = await openSender(browser, { signedIn: false });
  await page.evaluate(() => window.__cuecast!.seed(1024, 'Needs an account'));
  await page.getByRole('button', { name: 'Share…' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to share' })).toBeVisible();
  await page.context().close();
});

test('an unknown link says it cannot be found', async ({ page }) => {
  await page.goto('/v/AAAAAAAAAAAAAAAA');
  await expect(page.getByRole('heading', { name: "We can't find this link" })).toBeVisible();
});

test('a malformed slug is a 404', async ({ page }) => {
  const res = await page.goto('/v/bad');
  expect(res?.status()).toBe(404);
});
