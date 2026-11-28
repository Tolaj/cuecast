import { formatDuration } from '@cuecast/core';
import { publicLinkSchema, slugSchema } from '@cuecast/protocol';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { ViewerApp, type LinkInfo } from '@/components/ViewerApp';
import { DEFAULT_OG_IMAGE } from '@/lib/og';

const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:4000';

/** Server-side lookup, shared by the page and its metadata within one request. */
const getLinkInfo = cache(async (slug: string): Promise<LinkInfo> => {
  try {
    const res = await fetch(`${API_ORIGIN}/links/${slug}/public`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    const parsed = publicLinkSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : undefined;
  } catch {
    // API unreachable: render the page anyway and let the client try to connect.
    return undefined;
  }
});

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const base: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
  if (!slugSchema.safeParse(slug).success) return { ...base, title: 'Link not found' };
  const info = await getLinkInfo(slug);
  if (!info || info.status !== 'active') return { ...base, title: 'Shared recording' };

  const description = `${formatDuration(info.durationMs)} screen recording, sent directly from the sender's device.`;
  const images = info.hasThumbnail
    ? [{ url: `/api/links/${slug}/thumbnail.jpg`, alt: info.title }]
    : [DEFAULT_OG_IMAGE];
  return {
    ...base,
    title: info.title,
    description,
    openGraph: { type: 'video.other', title: info.title, description, siteName: 'Cuecast', images },
    twitter: {
      card: 'summary_large_image',
      images: images.map((i) => i.url),
      title: info.title,
      description,
    },
  };
}

export default async function ViewerPage({ params }: Props) {
  const { slug } = await params;
  if (!slugSchema.safeParse(slug).success) notFound();
  return <ViewerApp slug={slug} info={await getLinkInfo(slug)} />;
}
