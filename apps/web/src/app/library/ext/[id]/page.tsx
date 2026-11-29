import type { Metadata } from 'next';
import { ExtensionRecordingPage } from '@/components/library/RecordingPage';

export const metadata: Metadata = { title: 'Recording', robots: { index: false } };

/** The recording lives in the Chrome extension, so everything after the id happens client-side. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ExtensionRecordingPage id={(await params).id} />;
}
