import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openSender, seedAndShare, signIn } from './helpers';

/** WCAG 2.1 A and AA rules, light and dark. */
async function audit(page: Page, label: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    // Let the page restyle for the new scheme before sampling colors. Headless Chromium can take a
    // few hundred ms; switching themes live in a real browser was checked by hand and updates correctly.
    await page.waitForTimeout(300);
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const issues = result.violations.map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes
          .slice(0, 6)
          .map((n) => `${n.html.slice(0, 140)}\n    ${(n.any[0] ?? n.all[0])?.message ?? ''}`)
          .join('\n  ')}`,
    );
    expect(issues, `${label} [${scheme}]`).toEqual([]);
  }
}

test('home, empty library', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Record it yourself/ })).toBeVisible();
  await audit(page, 'home empty');
});

test('home with recordings, share dialog and sign-in dialog', async ({ browser }) => {
  const page = await openSender(browser, { signedIn: false });
  await page.evaluate(() => window.__cuecast!.seed(1024, 'Accessible clip'));
  await expect(page.getByTestId('recording-card')).toBeVisible();
  await audit(page, 'home with recordings');

  await page.getByRole('button', { name: 'Share…' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to share' })).toBeVisible();
  await audit(page, 'sign-in dialog');
  await page.keyboard.press('Escape');

  await signIn(page);
  await page.reload();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByRole('dialog').getByTestId('share-link')).not.toHaveValue('');
  await audit(page, 'share dialog');
  await page.context().close();
});

test('viewer states: waiting, ready, not found', async ({ browser }) => {
  const sender = await openSender(browser);
  const { slug } = await seedAndShare(sender, 64 * 1024, 'Viewer audit');
  const viewer = await (await browser.newContext()).newPage();
  await viewer.goto(`/v/${slug}`);
  await expect(viewer.getByTestId('viewer')).toHaveAttribute('data-state', 'ready');
  await audit(viewer, 'viewer ready');

  await viewer.goto('/v/AAAAAAAAAAAAAAAA');
  await expect(viewer.getByRole('heading', { name: "We can't find this link" })).toBeVisible();
  await audit(viewer, 'viewer not found');
  await viewer.context().close();
  await sender.context().close();
});

test('dashboard and settings, signed in', async ({ browser }) => {
  const page = await openSender(browser);
  await seedAndShare(page, 1024, 'Dashboard audit');
  await page.goto('/dashboard');
  await expect(page.getByTestId('links-table')).toBeVisible();
  await audit(page, 'dashboard');
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'AI agents (MCP)' })).toBeVisible();
  await audit(page, 'settings');
  await page.context().close();
});

test('keyboard: skip link and visible focus', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});

test('404 page is helpful and accessible', async ({ page }) => {
  const res = await page.goto('/no-such-page');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: "This page doesn't exist" })).toBeVisible();
  await audit(page, '404');
});

test('dashboard explains when the API is unreachable instead of showing no links', async ({
  browser,
}) => {
  const page = await openSender(browser);
  await page.route('**/api/links', (route) => route.fulfill({ status: 502, body: 'Bad gateway' }));
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: "Can't reach Cuecast right now" })).toBeVisible();
  await expect(page.getByText('No links yet')).toHaveCount(0);
  await audit(page, 'dashboard api down');
  await page.context().close();
});
