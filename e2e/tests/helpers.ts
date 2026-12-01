import { expect, type Browser, type Page } from '@playwright/test';

interface SeedResult {
  id: string;
  sha256: string;
}

interface Received {
  sha256: string;
  size: number;
  expected: number;
  complete: boolean;
}

type Hooks = {
  seed(size: number, name?: string): Promise<SeedResult>;
  share(id: string): Promise<string>;
  digest(id: string): Promise<string | null>;
  hosted(slug: string): boolean;
};

declare global {
  interface Window {
    __cuecast?: Hooks;
    __cuecastReceived?: Received;
  }
}

let userCounter = 0;

/**
 * Stubbed Google login: the API's test-only route signs in a made-up user and sets the same
 * httpOnly cookies real Google sign-in does. Each call gets a fresh user unless `email` is given.
 */
export async function signIn(page: Page, email = `e2e-${Date.now()}-${userCounter++}@example.com`) {
  const res = await page.request.post('/api/auth/test-login', {
    data: { email, name: 'E2E User' },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return email;
}

/** Opens the app in a fresh, signed-in context (its own IndexedDB) and waits for the E2E hooks. */
export async function openSender(browser: Browser, { signedIn = true } = {}): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  if (signedIn) await signIn(page);
  await page.goto('/library');
  await page.waitForFunction(() => !!window.__cuecast);
  return page;
}

/** Seeds a recording, creates its link and waits until this tab is hosting it. */
export async function seedAndShare(
  page: Page,
  size: number,
  name: string,
): Promise<SeedResult & { slug: string }> {
  const seeded = await page.evaluate(([s, n]) => window.__cuecast!.seed(s, n), [
    size,
    name,
  ] as const);
  const slug = await page.evaluate((id) => window.__cuecast!.share(id), seeded.id);
  await page.waitForFunction((s) => window.__cuecast!.hosted(s), slug);
  return { ...seeded, slug };
}

export async function openViewer(browser: Browser, slug: string): Promise<Page> {
  const ctx = await browser.newContext();
  const viewer = await ctx.newPage();
  await viewer.goto(`/v/${slug}`);
  return viewer;
}

export async function receivedFile(viewer: Page, timeout = 60_000): Promise<Received> {
  const handle = await viewer.waitForFunction(() => window.__cuecastReceived ?? null, undefined, {
    timeout,
  });
  return (await handle.jsonValue()) as Received;
}

export async function expectViewerState(viewer: Page, state: string): Promise<void> {
  await expect(viewer.getByTestId('viewer')).toHaveAttribute('data-state', state);
}

/** The signed-in sender's view of a link, straight from the API. */
export async function linkFromApi(page: Page, slug: string) {
  const res = await page.request.get('/api/links');
  const { links } = (await res.json()) as {
    links: { slug: string; viewCount: number; online: boolean; status: string }[];
  };
  return links.find((l) => l.slug === slug);
}
