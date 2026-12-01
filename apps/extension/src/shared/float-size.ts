/**
 * The floating controls grow a second row while pointed at. Chrome lets only an extension resize
 * that window without a click.
 */

export interface FloatResize {
  /** The window's height, its title bar included. */
  height: number;
  /** It grows downwards, because there's no room above it. */
  down: boolean;
}

/**
 * Worked out by the page showing the controls, which knows the screen. `heights` are those of the
 * controls themselves.
 */
export function planResize(
  win: Window,
  open: boolean,
  heights: { closed: number; open: number },
  wasDown: boolean,
): FloatResize {
  const frame = win.outerHeight - win.innerHeight;
  const top = (win.screen as Screen & { availTop?: number }).availTop ?? 0;
  return {
    height: frame + (open ? heights.open : heights.closed),
    down: open ? win.screenY - (heights.open - heights.closed) < top : wasDown,
  };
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

async function apply(openerTabId: number, { height, down }: FloatResize): Promise<void> {
  const win = await floatingWindow(openerTabId);
  if (win?.id === undefined || win.top === undefined || win.height === undefined) return;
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
