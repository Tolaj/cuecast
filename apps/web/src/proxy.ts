import { NextResponse, type NextRequest } from 'next/server';

const isDev = process.env.NODE_ENV !== 'production';
const wsOrigin = new URL(process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4000/ws').origin;
const GOOGLE = 'https://accounts.google.com';

/**
 * Per-request Content Security Policy. Scripts need this request's nonce; 'strict-dynamic' lets
 * those scripts load what they need (Google sign-in, on demand) without allowlisting hosts.
 * Next.js reads the nonce from the request header and puts it on its own scripts.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = [
    "default-src 'self'",
    // Dev only: React uses eval for better stack traces.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    // React style attributes (progress bars, marker positions) need inline styles.
    `style-src 'self' 'unsafe-inline' ${GOOGLE}/gsi/style`,
    `frame-src ${GOOGLE}/gsi/`,
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "font-src 'self'",
    // Signaling socket, Google sign-in, and the local cuecast-mcp bridge (any port).
    `connect-src 'self' ${wsOrigin} ${GOOGLE}/gsi/ ws://127.0.0.1:*`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not the API rewrite, static files or icons.
      source:
        '/((?!api|_next/static|_next/image|favicon.ico|icon.svg|icon-\\d+.png|apple-icon.png|og.png|manifest.webmanifest).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
