import type { Metadata } from 'next';
import { RecordingPage } from '@/components/library/RecordingPage';

export const metadata: Metadata = { title: 'Recording', robots: { index: false } };

/** The recording lives in the visitor's browser, so everything after the id happens client-side. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <RecordingPage id={(await params).id} />;
}
