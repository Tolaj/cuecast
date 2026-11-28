import type { Metadata } from 'next';
import Link from 'next/link';
import { ViewerHeader } from '@/components/AppHeader';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

export default function NotFound() {
  return (
    <>
      <ViewerHeader />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-[560px] px-6 py-24 text-center outline-none"
      >
        <p className="font-mono text-sm text-faint">404</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">This page doesn&apos;t exist</h1>
        <p className="mt-2 text-sm text-muted">
          If someone sent you a link, check that you copied all of it. Links look like
          <span className="font-mono text-ink"> /v/k3Rf9TqLw2xZ8mNa</span>.
        </p>
        <Link
          href="/"
          className="mt-8 inline-flex rounded-ctl bg-ink px-4 py-2 text-sm font-medium text-bg hover:opacity-90"
        >
          Go to Cuecast
        </Link>
      </main>
    </>
  );
}
