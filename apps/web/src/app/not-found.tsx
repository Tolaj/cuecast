import type { Metadata } from 'next';
import Link from 'next/link';
import { PlainPage } from '@/components/PlainPage';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

export default function NotFound() {
  return (
    <PlainPage
      title="This page doesn't exist"
      intro={
        <p>
          If someone sent you a link, check that you copied all of it. Links look like
          <span className="text-ink"> /v/k3Rf9TqLw2xZ8mNa</span>.
        </p>
      }
    >
      <Link
        href="/"
        className="inline-flex h-11 items-center rounded-full bg-ink px-6 font-semibold text-bg hover:opacity-85"
      >
        Go to Cuecast
      </Link>
    </PlainPage>
  );
}
