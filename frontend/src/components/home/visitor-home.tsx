import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ClubGrid } from './club-card';
import { ClubSearch } from './club-search';
import { HeroFloor } from './hero-floor';
import { Button } from '@/components/ui/button';
import { publicApi } from '@/lib/backend';
import type { ClubCard, Page } from '@/lib/contract';

const ways = [
  { title: 'A table', text: 'Choose how long and when, then pick the exact table from the club’s floor plan or from a list. It’s yours at once.' },
  { title: 'A class', text: 'See every date with its level, age group, coach and places left. Book one date at a time.' },
  { title: 'A coach', text: 'Ask for a 1-1 at a time your coach is free. The table is included and held while you wait for a yes.' },
];
const forClubs = ['Draw your floor and set a price for each kind of table', 'Run classes and 1-1 coaching with your own coaches', 'Sell credits and memberships', 'See who is playing, who has paid and what each coach is owed', 'Get paid into your own Stripe account, or take cash at the counter'];

export async function VisitorHome() {
  // The page must still open, and build, when the API can't answer.
  const clubs = await publicApi<Page<ClubCard>>('/clubs', { revalidate: 300 }).then(page => page?.items.slice(0, 6) ?? [], () => []);
  return <main>
    <div className="border-b border-line bg-surface"><section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-10 sm:px-6 sm:py-16 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
      <div><h1 className="text-[2.5rem] font-semibold leading-[1.05] tracking-tight sm:text-6xl">Pick a club. Pick a time. Pick your table.</h1>
        <p className="mt-5 max-w-lg text-lg leading-relaxed text-muted">Courtly is where table tennis clubs take bookings. Find a table, a class or a coach, and book it with one account.</p>
        <div className="mt-8"><ClubSearch /></div></div>
      <HeroFloor />
    </section></div>
    <div className="mx-auto max-w-6xl px-4 sm:px-6">
      {clubs.length > 0 && <section className="mt-14 sm:mt-20"><div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-6"><h2 className="text-2xl font-semibold tracking-tight">Clubs</h2><Link href="/clubs" className="inline-flex min-h-11 items-center gap-1.5 font-semibold underline-offset-4 hover:underline">See all<ArrowRight size={17} aria-hidden /></Link></div><ClubGrid clubs={clubs} /></section>}
      <section className="mt-14 sm:mt-20"><h2 className="text-2xl font-semibold tracking-tight">What you can book</h2>
        <dl className="mt-6 grid gap-x-10 gap-y-7 md:grid-cols-3">{ways.map(way => <div key={way.title} className="border-t-4 border-brand pt-4"><dt className="text-xl font-semibold tracking-tight">{way.title}</dt><dd className="mt-2 leading-relaxed text-muted">{way.text}</dd></div>)}</dl>
        <p className="mt-8 max-w-2xl leading-relaxed">You always see the price and the last moment to cancel for free before you book.</p></section>
      <section className="mt-14 grid gap-8 rounded-3xl bg-brand px-6 py-10 text-brand-ink sm:mt-20 sm:px-12 sm:py-14 lg:grid-cols-2 lg:gap-16">
        <div><h2 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Run a table tennis club?</h2><p className="mt-4 max-w-md text-lg leading-relaxed">Give it a booking page in its own colour. Set it up yourself and publish it when it’s ready. Courtly takes no fee.</p>
          <Button asChild size="lg" variant="outline" className="mt-7 border-transparent"><Link href="/for-clubs">Courtly for clubs<ArrowRight size={18} aria-hidden /></Link></Button></div>
        <ul className="divide-y divide-brand-ink/20 self-center">{forClubs.map(item => <li key={item} className="py-3.5 leading-relaxed">{item}</li>)}</ul>
      </section>
    </div>
  </main>;
}
