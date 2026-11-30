import mono from '@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?inline';
import sans from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?inline';
import floatCss from './float.css?inline';

/** Chrome's Document Picture-in-Picture: a small window that stays above every other window. */
interface DocumentPip {
  requestWindow(opts: {
    width: number;
    height: number;
    preferInitialWindowPlacement?: boolean;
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

/** Gives the floating window the widget's styles (a constructed sheet passes strict policies). */
export function dress(target: Window): void {
  const Sheet = (target as Window & typeof globalThis).CSSStyleSheet;
  const sheet = new Sheet();
  sheet.replaceSync(floatCss);
  target.document.adoptedStyleSheets = [sheet];
  target.document.title = 'Cuecast recording';
  addFonts(target);
}
