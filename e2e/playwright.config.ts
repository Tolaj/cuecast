import { defineConfig, devices } from '@playwright/test';

const CI = !!process.env.CI;
const WEB = 'http://localhost:3000';

// Lets getDisplayMedia run headless: fake devices, no picker UI, and auto-pick the tab with this title.
export const CAPTURE_TARGET_TITLE = 'Cuecast capture target';

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    // Full Chromium (new headless) rather than the headless shell, which lacks screen capture.
    channel: 'chromium',
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--auto-select-tab-capture-source-by-title=${CAPTURE_TARGET_TITLE}`,
        '--enable-usermedia-screen-capturing',
        '--allow-http-screen-capture',
        '--autoplay-policy=no-user-gesture-required',
      ],
    },
  },
  webServer: [
    {
      command: CI ? 'pnpm --filter @cuecast/api start' : 'pnpm --filter @cuecast/api dev',
      url: 'http://localhost:4000/health',
      reuseExistingServer: !CI,
      cwd: '..',
      env: { WEB_ORIGINS: WEB, JOIN_RATE_PER_MINUTE: '1000' },
    },
    {
      command: CI ? 'pnpm --filter @cuecast/web start' : 'pnpm --filter @cuecast/web dev',
      url: WEB,
      reuseExistingServer: !CI,
      cwd: '..',
      timeout: 180_000,
      env: { NEXT_PUBLIC_E2E: '1' },
    },
  ],
});
