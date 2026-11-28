import type { Metadata } from 'next';
import { Landing } from '@/components/landing/Landing';

export const metadata: Metadata = {
  title: { absolute: 'Cuecast · The recording tool for AI demos' },
};

export default function HomePage() {
  return <Landing />;
}
