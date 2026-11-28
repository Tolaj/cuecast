import type { Metadata } from 'next';
import { LibraryApp } from '@/components/library/LibraryApp';

export const metadata: Metadata = { title: 'Library', robots: { index: false } };

export default function LibraryPage() {
  return <LibraryApp />;
}
