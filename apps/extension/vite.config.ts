import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Four entry points: the background service worker, the offscreen document (recording, sharing
// and the MCP bridge live here because service workers can't run MediaRecorder or WebRTC), and
// two pages. The worker must keep a fixed name because the manifest points at it.
export default defineConfig({
  root: resolve(__dirname, 'src'),
  publicDir: resolve(__dirname, 'public'),
  envDir: __dirname,
  plugins: [react(), tailwindcss()],
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: true,
    target: 'chrome116',
    // Extension pages load modules directly; no polyfill needed.
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        background: resolve(__dirname, 'src/background.ts'),
        offscreen: resolve(__dirname, 'src/offscreen.html'),
        popup: resolve(__dirname, 'src/popup.html'),
        library: resolve(__dirname, 'src/library.html'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
      },
    },
  },
});
