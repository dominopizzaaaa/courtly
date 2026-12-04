import type { Metadata } from 'next';
import { HomeSwitch } from '@/components/home/home-switch';
import { VisitorHome } from '@/components/home/visitor-home';

// Prerendered, and refreshed in the background when clubs change.
export const revalidate = 300;
export const metadata: Metadata = { alternates: { canonical: '/' } };

export default function Page() {
  return <HomeSwitch expect="visitor"><VisitorHome /></HomeSwitch>;
}
