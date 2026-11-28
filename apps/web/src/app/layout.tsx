import { DEFAULT_OG_IMAGE } from '@/lib/og';
import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import './globals.css';

// next/font downloads these at build time and serves them from our origin. No runtime third-party requests.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  // Absolute URLs for Open Graph images on shared links.
  metadataBase: new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000'),
  title: { default: 'Cuecast · Record your screen. Keep it yours.', template: '%s · Cuecast' },
  description:
    'Local-first screen recorder for humans and AI agents. Recordings stay on your device and are shared peer to peer.',
  openGraph: { type: 'website', siteName: 'Cuecast', images: [DEFAULT_OG_IMAGE] },
  twitter: { card: 'summary_large_image', images: [DEFAULT_OG_IMAGE.url] },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fafaf9' },
    { media: '(prefers-color-scheme: dark)', color: '#0e0d0c' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Nonce-based CSP (src/proxy.ts) needs every page rendered per request.
  await connection();
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-bg font-sans text-ink">{children}</body>
    </html>
  );
}
