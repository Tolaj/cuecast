import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync } from 'node:fs';
import { build, defineConfig, loadEnv, type Plugin } from 'vite';

/** The Chrome Web Store package: its own folder, so `pnpm dev` never overwrites it. */
const STORE_BUILD = process.env.CUECAST_STORE_BUILD === '1';
const OUT_DIR = STORE_BUILD ? 'dist-store' : 'dist';

/**
 * The manifest's `key` pins the unpacked extension's ID for development. The Chrome Web Store
 * assigns its own ID and rejects uploads with a key, so store builds drop it.
 */
function storeManifest(): Plugin {
  return {
    name: 'cuecast-store-manifest',
    apply: 'build',
    closeBundle() {
      const path = resolve(__dirname, OUT_DIR, 'manifest.json');
      const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      // The site bridge runs only on the Cuecast website this build talks to.
      manifest.content_scripts = [{ matches: [`${webOrigin()}/*`], js: ['site-bridge.js'] }];
      if (STORE_BUILD) delete manifest.key;
      // Tests can't click the toolbar icon (which grants a tab), so test builds get the site.
      else if (process.env.VITE_E2E === '1') manifest.host_permissions = ['http://localhost/*'];
      writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    },
  };
}

/**
 * The in-page toolbar is injected with chrome.scripting, which only runs classic scripts, so it
 * is built on its own into one self-contained file.
 */
function toolbarScript(mode: string, define: Record<string, string>): Plugin {
  const dir = resolve(__dirname, 'src/toolbar');
  return {
    name: 'cuecast-toolbar',
    apply: 'build',
    buildStart() {
      for (const file of ['main.tsx', 'Toolbar.tsx', 'float.ts', 'float.css', 'page.css'])
        this.addWatchFile(resolve(dir, file));
    },
    async closeBundle() {
      await build({
        configFile: false,
        root: resolve(__dirname, 'src'),
        publicDir: false,
        envDir: repoRoot,
        mode,
        logLevel: 'warn',
        define: { ...define, 'process.env.NODE_ENV': JSON.stringify('production') },
        plugins: [react(), tailwindcss()],
        build: {
          outDir: resolve(__dirname, OUT_DIR),
          emptyOutDir: false,
          sourcemap: false,
          target: 'chrome116',
          lib: {
            entry: resolve(dir, 'main.tsx'),
            formats: ['iife'],
            name: 'cuecastToolbar',
            fileName: () => 'toolbar.js',
          },
        },
      });
    },
  };
}

// Entry points: the background service worker, the offscreen document (recording, sharing and
// the MCP bridge live here because service workers can't run MediaRecorder or WebRTC), and the
// pages (popup, library, one-time microphone permission). The worker must keep a fixed name because the manifest points at it.
const repoRoot = resolve(__dirname, '../..');

/** The website this build talks to, as in src/shared/config.ts. */
function webOrigin(): string {
  const fromEnv =
    process.env.VITE_WEB_ORIGIN ?? loadEnv('production', repoRoot, '').VITE_WEB_ORIGIN;
  return (fromEnv || 'http://localhost:3000').replace(/\/$/, '');
}

/** GOOGLE_CLIENT_ID is shared with the web app and the API. */
const sharedDefine = (mode: string) => ({
  'import.meta.env.VITE_GOOGLE_CLIENT_ID': JSON.stringify(
    process.env.GOOGLE_CLIENT_ID ?? loadEnv(mode, repoRoot, '').GOOGLE_CLIENT_ID ?? '',
  ),
});

export default defineConfig(({ mode }) => ({
  root: resolve(__dirname, 'src'),
  publicDir: resolve(__dirname, 'public'),
  // One .env for the whole repo, at the root.
  envDir: repoRoot,
  define: sharedDefine(mode),
  plugins: [react(), tailwindcss(), storeManifest(), toolbarScript(mode, sharedDefine(mode))],
  build: {
    outDir: resolve(__dirname, OUT_DIR),
    emptyOutDir: true,
    sourcemap: !STORE_BUILD,
    target: 'chrome116',
    // Extension pages load modules directly; no polyfill needed.
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        background: resolve(__dirname, 'src/background.ts'),
        offscreen: resolve(__dirname, 'src/offscreen.html'),
        popup: resolve(__dirname, 'src/popup.html'),
        library: resolve(__dirname, 'src/library.html'),
        permission: resolve(__dirname, 'src/permission.html'),
        controls: resolve(__dirname, 'src/controls.html'),
        'site-bridge': resolve(__dirname, 'src/site-bridge.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'background' || chunk.name === 'site-bridge'
            ? `${chunk.name}.js`
            : 'assets/[name]-[hash].js',
      },
    },
  },
}));
