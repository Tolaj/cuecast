import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { openSender, signIn } from './helpers';

/** The bytes `window.__cuecast.seed` makes, so a copy can be checked without sharing the page. */
function seededSha(size: number): string {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
  return createHash('sha256').update(bytes).digest('hex');
}

const emailOf = () => `lib-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

/** The first sign-in is noted once the page has loaded; recordings after it sync by themselves. */
const synced = (page: Page) =>
  page.waitForFunction(() => !!localStorage.getItem('cuecast:sync'), undefined, {
    timeout: 30_000,
  });

test.describe('one library across devices', () => {
  test('another browser gets a video straight from the one that holds it', async ({ browser }) => {
    test.setTimeout(150_000);
    const email = emailOf();
    const ctxA = await browser.newContext();
    const a = await ctxA.newPage();
    await signIn(a, email);
    await a.goto('/library');
    await a.waitForFunction(() => !!window.__cuecast);
    await synced(a);
    const size = 2 * 1024 * 1024 + 7;
    const { id, sha256 } = await a.evaluate(
      (s) => window.__cuecast!.seed(s, 'Made on laptop'),
      size,
    );
    expect(sha256).toBe(seededSha(size));

    // Another browser, same account: it lists the recording but has no video yet.
    const ctxB = await browser.newContext();
    const b = await ctxB.newPage();
    await signIn(b, email);
    await b.goto('/library');
    const row = b.locator(`[data-id="${id}"]`);
    await expect(row).toHaveAttribute('data-where', 'elsewhere', { timeout: 30_000 });
    await expect(row).toContainText('On another device');
    await row.getByRole('button', { name: 'Get video' }).click();

    // It comes over directly and is kept: the row now plays from this browser.
    await expect(row).toHaveAttribute('data-where', 'here', { timeout: 90_000 });
    await b.waitForFunction(() => !!window.__cuecast);
    expect(await b.evaluate((i) => window.__cuecast!.digest(i), id)).toBe(sha256);
    // Both devices hold it now.
    const { recordings } = (await (await b.request.get('/api/recordings')).json()) as {
      recordings: { id: string; holders: unknown[] }[];
    };
    expect(recordings.find((r) => r.id === id)?.holders).toHaveLength(2);
    await ctxA.close();
    await ctxB.close();
  });

  test('recordings made before signing in are only shown elsewhere after a yes', async ({
    browser,
  }) => {
    const email = emailOf();
    const a = await openSender(browser, { signedIn: false });
    const { id } = await a.evaluate(() => window.__cuecast!.seed(4096, 'Made signed out'));
    await signIn(a, email);
    await a.reload();
    await a.waitForFunction(() => !!window.__cuecast);

    const ctxB = await browser.newContext();
    const b = await ctxB.newPage();
    await signIn(b, email);
    await b.goto('/library');
    // Nothing was asked of the account yet: the other browser sees nothing.
    await expect(a.getByRole('region', { name: 'Your earlier recordings' })).toBeVisible();
    expect(
      ((await (await b.request.get('/api/recordings')).json()) as { recordings: unknown[] })
        .recordings,
    ).toHaveLength(0);

    await a.getByRole('button', { name: 'Yes, show them' }).click();
    await b.reload();
    await expect(b.locator(`[data-id="${id}"]`)).toHaveAttribute('data-where', 'elsewhere', {
      timeout: 30_000,
    });
    await ctxB.close();
    await a.context().close();
  });

  test('a recording kept on this device only never goes to the account', async ({ browser }) => {
    const a = await openSender(browser);
    await synced(a);
    const { id } = await a.evaluate(() => window.__cuecast!.seed(4096, 'Private clip'));
    await expect
      .poll(
        async () =>
          ((await (await a.request.get('/api/recordings')).json()) as { recordings: unknown[] })
            .recordings.length,
      )
      .toBe(1);
    // Turning the switch off takes it back out of the account.
    const toggle = a.getByRole('switch', { name: 'Show Private clip on my other devices' });
    // The newest row starts open.
    const more = a.getByRole('button', { name: 'More for Private clip' });
    await expect(more).toBeVisible();
    if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
    await toggle.click();
    await expect
      .poll(
        async () =>
          ((await (await a.request.get('/api/recordings')).json()) as { recordings: unknown[] })
            .recordings.length,
      )
      .toBe(0);
    await a.reload();
    await a.waitForFunction(() => !!window.__cuecast);
    await a.waitForTimeout(1500);
    expect(
      ((await (await a.request.get('/api/recordings')).json()) as { recordings: unknown[] })
        .recordings,
    ).toHaveLength(0);
    expect(await a.locator(`[data-id="${id}"]`).count()).toBe(1);
    await a.context().close();
  });
});
