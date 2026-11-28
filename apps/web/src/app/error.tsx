'use client';

import { Button } from '@cuecast/ui';
import Link from 'next/link';
import { useEffect } from 'react';
import { PlainPage } from '@/components/PlainPage';

/** Catches render errors below the root layout. Recordings live in IndexedDB, so they're unaffected. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // Local only: Cuecast sends no telemetry.
    console.error(error);
  }, [error]);

  return (
    <PlainPage
      title="Something went wrong"
      intro={
        <p>
          This page hit an error. Your recordings are safe: they&apos;re stored in this browser, not
          on this page.
        </p>
      }
    >
      <div className="flex gap-3">
        <Button variant="ink" onClick={retry}>
          Try again
        </Button>
        <Link
          href="/"
          className="inline-flex h-10 items-center rounded-full border border-line px-5 text-sm font-semibold hover:bg-raised"
        >
          Go to Cuecast
        </Link>
      </div>
    </PlainPage>
  );
}
