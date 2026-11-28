// Builds the Chrome Web Store upload: `pnpm --filter @cuecast/extension package`.
// Writes cuecast-extension.zip, talking to the hosted app (override with CUECAST_WEB_URL).
import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const webUrl = process.env.CUECAST_WEB_URL ?? 'https://cuecast.swapniljadhav.com';
const zip = resolve(root, 'cuecast-extension.zip');

execSync('npx vite build', {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    CUECAST_STORE_BUILD: '1',
    VITE_WEB_ORIGIN: webUrl,
    // Never ship the test sign-in or test hooks, whatever the local .env says.
    VITE_TEST_LOGIN: '0',
    VITE_E2E: '0',
  },
});
rmSync(zip, { force: true });
execSync(`zip -qr "${zip}" .`, { cwd: resolve(root, 'dist-store') });
console.log(`\n${zip}\nBuilt for ${webUrl}`);
