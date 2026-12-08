'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { BookingCard } from '@/components/booking/booking-card';
import { Button } from '@/components/ui/button';
import { EmptyState, Loading, LoadError } from '@/components/ui/surface';
import type { Me, MyBooking, Page, Wallet } from '@/lib/contract';
import { coachingHref } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { credits, initials } from '@/lib/utils';

/** Home for someone who is signed in: what's next, then their clubs. */
export function MyHome({ me }: { me: Me }) {
  const bookings = useApi<Page<MyBooking>>('/me/bookings?when=upcoming');
  const wallets = useApi<Wallet[]>('/me/wallets');
  const next = bookings.data?.items.slice(0, 3) ?? [];
  // Clubs they hold credits at, then clubs they only have a booking with.
  const clubs = new Map<string, Wallet['club'] & { balance: number; pass: string | null }>((wallets.data ?? []).map(wallet => [wallet.club.slug, { ...wallet.club, balance: wallet.balance, pass: wallet.passes[0]?.name ?? null }]));
  for (const { club } of bookings.data?.items ?? []) if (!clubs.has(club.slug)) clubs.set(club.slug, { slug: club.slug, name: club.name, logoUrl: club.logoUrl, live: club.live, balance: 0, pass: null });
  return <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
    <h1 className="text-3xl font-semibold tracking-tight">Hi {me.user.name.split(' ')[0]}</h1>
    <section className="mt-7"><div className="mb-3 flex items-baseline justify-between"><h2 className="text-lg font-semibold tracking-tight">Coming up</h2>{next.length > 0 && <Link href="/bookings" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline">All bookings<ArrowRight size={16} aria-hidden /></Link>}</div>
      {bookings.loading ? <Loading /> : !bookings.data ? <LoadError message={bookings.error ?? ''} retry={() => void bookings.reload()} />
        : next.length ? <ul className="space-y-3">{next.map(booking => <li key={booking.placeId}><BookingCard booking={booking} /></li>)}</ul>
          : <EmptyState title="Nothing booked" action={<Button asChild><Link href="/clubs">Find a club</Link></Button>}>Your next table, class or 1-1 shows here.</EmptyState>}</section>
    {clubs.size > 0 && <section className="mt-10"><h2 className="mb-3 text-lg font-semibold tracking-tight">Your clubs</h2><ul className="grid gap-3 sm:grid-cols-2">{[...clubs.values()].map(club => <li key={club.slug} className="flex flex-col rounded-2xl border border-line bg-surface p-4">
      <ClubLink club={club}>{club.logoUrl ? <img src={club.logoUrl} alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover" /> : <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-soft font-semibold">{initials(club.name)}</span>}<span className="font-semibold">{club.name}</span></ClubLink>
      <p className="mt-2 flex-1 text-sm text-muted">{[credits(club.balance), club.pass].filter(Boolean).join(' · ')}</p>
      {!club.live ? <p className="mt-3 text-sm text-muted">Not taking bookings at the moment.</p> : <div className="mt-3 flex gap-2"><Button asChild size="sm" className="min-h-11 flex-1"><Link href={`/c/${club.slug}/tables`}>Book<span className="sr-only"> a table at {club.name}</span></Link></Button><Button asChild size="sm" variant="outline" className="min-h-11 flex-1"><Link href={`/c/${club.slug}/pricing`}>Prices<span className="sr-only"> at {club.name}</span></Link></Button></div>}
    </li>)}</ul></section>}
    {/* Someone who runs a club starts in its tools instead, so these are clubs they coach at. */}
    {me.clubs.length > 0 && <section className="mt-10"><h2 className="mb-3 text-lg font-semibold tracking-tight">Clubs you coach at</h2><ul className="space-y-2">{me.clubs.map(club => <li key={club.slug}><Link href={coachingHref(club.slug, '')} className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 font-semibold transition-colors hover:border-brand"><span className="min-w-0 wrap-anywhere">{club.name}</span><ArrowRight size={18} aria-hidden className="shrink-0 text-muted" /></Link></li>)}</ul></section>}
  </main>;
}

/** A hidden club has no page to open. */
const ClubLink = ({ club, children }: { club: Wallet['club']; children: ReactNode }) => club.live
  ? <Link href={`/c/${club.slug}`} className="flex items-center gap-3 underline-offset-4 hover:underline">{children}</Link> : <div className="flex items-center gap-3">{children}</div>;
