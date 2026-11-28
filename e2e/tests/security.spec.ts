import { expect, test } from '@playwright/test';

test('pages send a nonce-based CSP and nothing is blocked', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to (load|execute|connect)/i.test(m.text()))
      violations.push(m.text());
  });

  const first = await page.goto('/');
  const csp = first?.headers()['content-security-policy'] ?? '';
  const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) ?? '';
  expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
  expect(scriptSrc).toContain("'strict-dynamic'");
  expect(scriptSrc).not.toContain("'unsafe-inline'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");

  // The app actually ran (hydrated) under that policy.
  await page.goto('/library');
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeEnabled();

  // A new nonce for every request.
  const second = await page.goto('/');
  expect(second?.headers()['content-security-policy']).not.toBe(csp);

  for (const path of ['/library', '/settings', '/v/AAAAAAAAAAAAAAAA']) await page.goto(path);
  expect(violations).toEqual([]);
});

test('security headers on every page', async ({ page }) => {
  const res = await page.goto('/settings');
  const h = res!.headers();
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['referrer-policy']).toBe('no-referrer');
  expect(h['x-powered-by']).toBeUndefined();
});

test('default link preview and web manifest', async ({ page, request }) => {
  await page.goto('/');
  const og = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect(og).toMatch(/\/og\.png$/);
  const img = await request.get(new URL(og!).pathname);
  expect(img.headers()['content-type']).toBe('image/png');
  const manifest = await request.get('/manifest.webmanifest');
  expect((await manifest.json()).icons).toHaveLength(2);
});
