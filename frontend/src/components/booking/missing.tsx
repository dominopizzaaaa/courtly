import Link from 'next/link';
import { Button } from '@/components/ui/button';

export { orMissing } from '@/lib/booking/or-missing';

const ways = {
  booking: { title: 'We can’t find this booking', href: '/bookings', action: 'See my bookings' },
  payment: { title: 'We can’t find this payment', href: '/wallet', action: 'See my wallet' },
} as const;

/** Said when `orMissing` found nothing, with the one way on. */
export function Missing({ what }: { what: keyof typeof ways }) {
  const way = ways[what];
  return <div className="py-6">
    <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{way.title}</h1>
    <p className="mt-2 max-w-xl text-muted">The link may be old or incomplete, or it may belong to another account. Check that you’re signed in as yourself.</p>
    <Button asChild className="mt-6"><Link href={way.href}>{way.action}</Link></Button>
  </div>;
}
