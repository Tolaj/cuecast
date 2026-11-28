import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// One .env for the whole repo, at the root. Variables already set (Vercel, CI, e2e) win.
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const apiOrigin = process.env.API_ORIGIN ?? 'http://localhost:4000';

// The Content-Security-Policy header is set per request in src/proxy.ts (it carries a nonce).
const securityHeaders = [
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Permissions-Policy',
    value: 'display-capture=(self), microphone=(self), camera=(), geolocation=()',
  },
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // GOOGLE_CLIENT_ID is shared with the API and the extension; the browser needs it too.
  env: { NEXT_PUBLIC_GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? '' },
  transpilePackages: ['@cuecast/core', '@cuecast/protocol', '@cuecast/ui'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  // Same-origin /api keeps auth cookies first-party. WebSockets connect to the API directly.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin}/:path*` }];
  },
};

export default config;
