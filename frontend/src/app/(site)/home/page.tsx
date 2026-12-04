import type { Metadata } from 'next';
import { HomeSwitch } from '@/components/home/home-switch';
import { VisitorHome } from '@/components/home/visitor-home';

// What proxy.ts serves at `/` to someone with a session cookie. When that
// session has ended, it falls back to the page every visitor sees.
export const revalidate = 300;
export const metadata: Metadata = { alternates: { canonical: '/' }, robots: { index: false, follow: true } };

export default function Page() {
  return <HomeSwitch expect="person"><VisitorHome /></HomeSwitch>;
}
