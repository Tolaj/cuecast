import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/cli.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  clean: true,
  sourcemap: true,
  // Published to npm on its own, so the workspace protocol package is bundled in.
  noExternal: [/^@cuecast\//],
  banner: { js: '#!/usr/bin/env node' },
});
