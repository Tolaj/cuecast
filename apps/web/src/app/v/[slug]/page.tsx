import { slugSchema } from '@cuecast/protocol';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ViewerApp } from '@/components/ViewerApp';

// Phase 2 adds title, duration, thumbnail and Open Graph tags from the link's metadata.
export const metadata: Metadata = {
  title: 'Shared recording',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function ViewerPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!slugSchema.safeParse(slug).success) notFound();
  return <ViewerApp slug={slug} />;
}
