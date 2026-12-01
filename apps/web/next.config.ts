import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// One .env for the whole repo, at the root. Variables already set (Vercel, CI, e2e) win.
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// The Content-Security-Policy header is set per request in src/proxy.ts (it carries a nonce).
const securityHeaders = [
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Permissions-Policy',
    // The camera is for recordings that draw you in a corner.
    value: 'display-capture=(self), microphone=(self), camera=(self), geolocation=()',
  },
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // GOOGLE_CLIENT_ID is shared with the API and the extension; the browser needs it too.
  env: { NEXT_PUBLIC_GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? '' },
  transpilePackages: ['@cuecast/api', '@cuecast/core', '@cuecast/protocol', '@cuecast/ui'],
  // The test-only sign-in route is compiled out unless this build is for e2e or local testing.
  compiler: {
    define: {
      'process.env.CUECAST_STRIP_TEST_AUTH': JSON.stringify(
        process.env.NEXT_PUBLIC_TEST_LOGIN === '1' ? '0' : '1',
      ),
    },
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
