import type { Metadata } from 'next';
import Link from 'next/link';
import { ViewerHeader } from '@/components/SiteHeader';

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
        <p className="font-display text-[96px] font-semibold leading-none tracking-[-0.04em] text-accent">
          404
        </p>
        <h1 className="mt-4 text-[36px] font-semibold leading-tight">
          This page doesn&apos;t exist
        </h1>
        <p className="mt-2 text-sm text-muted">
          If someone sent you a link, check that you copied all of it. Links look like
          <span className="text-ink"> /v/k3Rf9TqLw2xZ8mNa</span>.
        </p>
        <Link
          href="/"
          className="mt-8 inline-flex h-10 items-center rounded-full bg-ink px-5 text-sm font-medium text-bg hover:opacity-85"
        >
          Go to Cuecast
        </Link>
      </main>
    </>
  );
}
