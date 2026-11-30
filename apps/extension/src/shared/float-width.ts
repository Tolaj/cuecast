/**
 * The floating controls are narrow at rest and widen while pointed at. Chrome lets only an
 * extension resize that window without a click, and never makes it narrower than 240px.
 */

export const NARROW = 240;
/** The width the open RecorderWidget is laid out for. */
const WIDE = 320;

/** The left edge of the screen a window is on. */
export function screenLeft(win: Window): number {
  return Math.round((win.screen as Screen & { availLeft?: number }).availLeft ?? 0);
}

async function floatingWindow(openerTabId: number): Promise<chrome.windows.Window | undefined> {
  // A window that has only just opened may not be listed yet.
  for (let attempt = 0; attempt < 10; attempt++) {
    const all = await chrome.windows.getAll({ populate: true });
    const found = all.find(
      (w) => w.alwaysOnTop && w.tabs?.some((t) => t.openerTabId === openerTabId),
    );
    if (found) return found;
    await new Promise((r) => setTimeout(r, 100));
  }
  return undefined;
}

async function resize(openerTabId: number, open: boolean, minLeft: number): Promise<void> {
  const win = await floatingWindow(openerTabId);
  if (win?.id === undefined || win.left === undefined || win.width === undefined) return;
  const width = open ? WIDE : NARROW;
  if (width === win.width) return;
  // The right edge stays put, unless that would push the window off the left of the screen.
  const left = Math.max(minLeft, win.left + win.width - width);
  await chrome.windows.update(win.id, { left, width });
}

let last: Promise<unknown> = Promise.resolve();

/** Widens or narrows the floating window opened by the tab `openerTabId`, one change at a time. */
export function widenFloating(openerTabId: number, open: boolean, minLeft: number): Promise<void> {
  const next = last.then(() => resize(openerTabId, open, minLeft)).catch(() => {});
  last = next;
  return next;
}
