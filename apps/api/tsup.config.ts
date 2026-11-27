import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  // Workspace packages ship TypeScript source, so bundle them into the output.
  noExternal: [/^@cuecast\//],
  // Compiles the test-only login route out of production bundles (see app.ts).
  define: { 'process.env.CUECAST_STRIP_TEST_AUTH': '"1"' },
});
