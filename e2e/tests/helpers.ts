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
  share(id: string): Promise<void>;
  sharing(): { statuses: Record<string, { slug: string | null }> };
};

declare global {
  interface Window {
    __cuecast?: Hooks;
    __cuecastReceived?: Received;
  }
}

/** Opens the app in a fresh context (its own IndexedDB) and waits for the E2E hooks. */
export async function openSender(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  await page.waitForFunction(() => !!window.__cuecast);
  return page;
}

export async function seedAndShare(
  page: Page,
  size: number,
  name: string,
): Promise<SeedResult & { slug: string }> {
  const seeded = await page.evaluate(([s, n]) => window.__cuecast!.seed(s, n), [
    size,
    name,
  ] as const);
  await page.evaluate((id) => window.__cuecast!.share(id), seeded.id);
  const slug = await page.waitForFunction(
    (id) => window.__cuecast!.sharing().statuses[id]?.slug ?? null,
    seeded.id,
  );
  return { ...seeded, slug: (await slug.jsonValue()) as string };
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
