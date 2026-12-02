/**
 * The floating controls grow a second row while pointed at, and a frame for the camera. Chrome
 * lets only an extension resize that window without a click.
 */

export interface FloatResize {
  /** The window's height, its title bar included. */
  height: number;
  /** It grows downwards, because there's no room above it. */
  down: boolean;
}

/** The separate controls window, which holds both rows all the time. */
export const CONTROLS_WINDOW = { width: 272, height: 140 };

/**
 * Worked out by the page showing the controls, which knows the screen. `height` is the controls'
 * own, `smallest` their height with nothing opened: only from there is the direction chosen
 * again, so the first row stays put while the window is larger.
 */
export function planResize(
  win: Window,
  height: number,
  smallest: number,
  wasDown: boolean,
): FloatResize {
  const total = win.outerHeight - win.innerHeight + height;
  const more = total - win.outerHeight;
  const top = (win.screen as Screen & { availTop?: number }).availTop ?? 0;
  const choose = more > 0 && win.innerHeight <= smallest + 1;
  return { height: total, down: choose ? win.screenY - more < top : wasDown };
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

/** The size each floating window keeps, by the tab that opened it: set by this file only. */
const kept = new Map<number, { width: number; height: number }>();

async function apply(openerTabId: number, { height, down }: FloatResize): Promise<void> {
  const win = await floatingWindow(openerTabId);
  if (win?.id === undefined || win.top === undefined || win.height === undefined) return;
  // The width is the one it opened with; the height is what the toolbar has asked for.
  kept.set(openerTabId, { width: kept.get(openerTabId)?.width ?? win.width ?? 0, height });
  if (height === win.height) return;
  // The edge next to the first row stays where it is.
  const top = down ? win.top : win.top + win.height - height;
  await chrome.windows.update(win.id, { top, height });
}

let last: Promise<unknown> = Promise.resolve();

/** Resizes the floating window opened by the tab `openerTabId`, one change at a time. */
export function resizeFloating(openerTabId: number, to: FloatResize): Promise<void> {
  const next = last.then(() => apply(openerTabId, to)).catch(() => {});
  last = next;
  return next;
}

/**
 * The floating window has one size, and only the toolbar changes its height. A drag of its edge is
 * put back: call this once, with the worker's other listeners.
 */
export function keepFloatingSize(): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  chrome.windows.onBoundsChanged.addListener((changed) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const win = await chrome.windows.get(changed.id!, { populate: true });
        const opener = win.alwaysOnTop ? win.tabs?.[0]?.openerTabId : undefined;
        const want = opener === undefined ? undefined : kept.get(opener);
        if (!want || !want.width) return;
        if (win.width === want.width && win.height === want.height) return;
        await chrome.windows.update(changed.id!, { width: want.width, height: want.height });
      } catch {
        // The window closed.
      }
    }, 150);
  });
}
