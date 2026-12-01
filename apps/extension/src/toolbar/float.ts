import mono from '@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?inline';
import sans from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?inline';
import { E2E } from '../shared/config';
import floatCss from './float.css?inline';

/** Chrome's Document Picture-in-Picture: a small window that stays above every other window. */
interface DocumentPip {
  requestWindow(opts: {
    width: number;
    height: number;
    preferInitialWindowPlacement?: boolean;
    disallowReturnToOpener?: boolean;
  }): Promise<Window>;
}

/** Only on secure (https and localhost) pages, in Chrome and Edge. */
export const pipApi = (): DocumentPip | undefined =>
  (window as unknown as { documentPictureInPicture?: DocumentPip }).documentPictureInPicture;

/**
 * Adds our typefaces to a document. The fonts are bytes inside this script: loading them by URL
 * would be blocked by the content security policy of many sites.
 */
export function addFonts(target: Window): void {
  const Face = (target as Window & typeof globalThis).FontFace;
  for (const [family, data] of [
    ['Cuecast Geist', sans],
    ['Cuecast Geist Mono', mono],
  ] as const) {
    const raw = atob(data.slice(data.indexOf(',') + 1));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const face = new Face(family, bytes, { weight: '100 900' });
    target.document.fonts.add(face);
    void face.load().catch(() => {});
  }
}

/**
 * Gives the floating window the widget's styles (a constructed sheet passes strict policies) and
 * returns where the widget goes. The window belongs to the page it floats from, whose scripts can
 * look into it, and your camera and screen are shown there: so the widget lives in a closed
 * shadow root, which they can't open. It is open in test builds so tests can.
 */
export function dress(target: Window): HTMLElement {
  const Sheet = (target as Window & typeof globalThis).CSSStyleSheet;
  const outside = new Sheet();
  outside.replaceSync('body { margin: 0; background: #0a0a0a; }');
  target.document.adoptedStyleSheets = [outside];
  const host = target.document.createElement('div');
  const shadow = host.attachShadow({ mode: E2E ? 'open' : 'closed' });
  const sheet = new Sheet();
  sheet.replaceSync(floatCss);
  shadow.adoptedStyleSheets = [sheet];
  const container = target.document.createElement('div');
  shadow.append(container);
  target.document.body.append(host);
  target.document.title = 'Cuecast recording';
  addFonts(target);
  return container;
}
