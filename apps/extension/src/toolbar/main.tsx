import { createRoot } from 'react-dom/client';
import { E2E } from '../shared/config';
import { addFonts } from './float';
import pageCss from './page.css?inline';
import { Toolbar } from './Toolbar';

/**
 * Injected into the current page when the extension icon is clicked. A second click takes the
 * toolbar away again. Built as one classic script (Chrome can't inject modules).
 */
const scope = window as unknown as { __cuecastToolbar?: { close: () => void } };

function mount(): { close: () => void } {
  const host = document.createElement('div');
  host.setAttribute('data-cuecast-toolbar', '');
  host.style.cssText =
    'all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647';
  // Closed, so the page can't reach in. Open in test builds so tests can.
  const shadow = host.attachShadow({ mode: E2E ? 'open' : 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(pageCss);
  shadow.adoptedStyleSheets = [sheet];
  addFonts(window);
  const container = document.createElement('div');
  shadow.append(container);
  document.documentElement.append(host);
  const root = createRoot(container);
  const close = () => {
    delete scope.__cuecastToolbar;
    // Not during React's own event handling.
    queueMicrotask(() => {
      root.unmount();
      host.remove();
    });
  };
  root.render(<Toolbar onClose={close} />);
  return { close };
}

if (scope.__cuecastToolbar) scope.__cuecastToolbar.close();
else scope.__cuecastToolbar = mount();
