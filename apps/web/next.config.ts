import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV !== 'production';
const apiOrigin = process.env.API_ORIGIN ?? 'http://localhost:4000';
const wsUrl = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4000/ws';
const wsOrigin = new URL(wsUrl).origin;

// Google Identity Services is the only third-party script, loaded on demand for sign-in.
const GOOGLE = 'https://accounts.google.com';

// WebRTC itself isn't governed by CSP; we only need to allow the signaling socket,
// blob: URLs for local playback, and data:/blob: images for thumbnails.
// TODO(phase 6): move script-src to per-request nonces and drop 'unsafe-inline'.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} ${GOOGLE}/gsi/client`,
  `style-src 'self' 'unsafe-inline' ${GOOGLE}/gsi/style`,
  `frame-src ${GOOGLE}/gsi/`,
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self'",
  // ws://127.0.0.1:* is the local cuecast-mcp bridge (any port, configurable by the user).
  `connect-src 'self' ${wsOrigin} ${GOOGLE}/gsi/ ws://127.0.0.1:*`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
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
