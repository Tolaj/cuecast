'use client';

import { Button } from '@cuecast/ui';
import Link from 'next/link';
import { useEffect } from 'react';

/** Catches render errors below the root layout. Recordings live in IndexedDB, so they're unaffected. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // Local only: Cuecast sends no telemetry.
    console.error(error);
  }, [error]);

  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto max-w-[560px] px-6 py-24 text-center outline-none"
    >
      <h1 className="text-[40px] font-semibold leading-[1.05]">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted">
        This page hit an error. Your recordings are safe: they&apos;re stored in this browser, not
        on this page.
      </p>
      <div className="mt-8 flex justify-center gap-3">
        <Button variant="ink" onClick={retry}>
          Try again
        </Button>
        <Link
          href="/"
          className="inline-flex h-10 items-center rounded-full bg-raised px-5 text-sm font-medium hover:bg-line"
        >
          Go to Cuecast
        </Link>
      </div>
    </main>
  );
}
