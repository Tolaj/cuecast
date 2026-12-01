import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LibraryApp } from '@/components/library/LibraryApp';

export const metadata: Metadata = { title: 'Library', robots: { index: false } };

export default function LibraryPage() {
  return (
    <Suspense>
      <LibraryApp />
    </Suspense>
  );
}
