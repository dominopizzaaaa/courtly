import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Club not found', robots: { index: false, follow: false } };

export default function ClubNotFound() {
  return <main className="mx-auto max-w-xl px-4 py-20 text-center sm:px-6">
    {/* An unknown club fails while the metadata loads, so the title above is not used. */}
    <title>Club not found | Courtly</title>
    <h1 className="text-3xl font-semibold tracking-tight">We couldn’t find that club</h1>
    <p className="mt-3 text-muted">The link may be mistyped, or the club may not be taking bookings on Courtly now.</p>
    <Button asChild size="lg" className="mt-7"><Link href="/clubs">See all clubs</Link></Button>
  </main>;
}
