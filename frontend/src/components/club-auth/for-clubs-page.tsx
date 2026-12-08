import Link from 'next/link';
import { ArrowRight, CalendarClock, CreditCard, GraduationCap, HandCoins, Map, Wallet } from 'lucide-react';
import { ClubWordmark } from './club-auth-shell';
import { ClubFloorArt } from './club-floor-art';
import { ForClubsActions } from './for-clubs-actions';
import { onInkPrimary, onInkSecondary } from './on-ink';
import { SkipLink } from '@/components/shell/skip-link';
import { SiteFooter } from '@/components/shell/site-footer';
import { Button } from '@/components/ui/button';
import { CLUB_LOGIN_PATH, CLUB_SIGNUP_PATH } from '@/lib/club-paths';

const features = [
  { icon: Map, title: 'Your floor, your prices', text: 'Draw your tables as they stand and set a price for each kind. Players pick the exact table, on the map or from a list.' },
  { icon: CalendarClock, title: 'The day at a glance', text: 'A calendar of every booking, class and 1-1, and which tables are in play right now. Drag a booking to move it.' },
  { icon: GraduationCap, title: 'Classes and your coaches', text: 'Run a class timetable and 1-1 coaching by the hour with your own coaches and their own tiers.' },
  { icon: Wallet, title: 'Credits and memberships', text: 'Sell credit top-ups and memberships. Players spend them when they book, and see what they have left.' },
  { icon: HandCoins, title: 'Coach pay, worked out', text: 'Set each coach’s hourly rate and see the hours and the amount you owe them.' },
  { icon: CreditCard, title: 'Paid your way', text: 'Card payments go straight to your own Stripe account, or take cash at the counter. Courtly takes no fee.' },
];
const steps = [
  { title: 'Create your account and club', text: 'Your details, your club’s name and where people play.' },
  { title: 'Add tables, prices and hours', text: 'Draw your floor, set prices, add classes and coaches. A checklist shows what’s left.' },
  { title: 'Publish', text: 'When the checklist is done, publish your page. Players find you and book straight away.' },
];
const evening = [
  { time: '7:00 pm', what: 'Normal Table 4', state: 'Booked' },
  { time: '7:30 pm', what: 'Improvers class', state: '8 of 10 places' },
  { time: '8:00 pm', what: '1-1 coaching', state: 'Paid with credits' },
];

/** The club side's front door: what a club gets, how it starts, and the way in. */
export function ForClubsPage() {
  return <div className="min-h-dvh bg-canvas">
    <SkipLink to="for-clubs-content" />
    <div className="on-ink bg-ink">
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-4 sm:px-6"><ClubWordmark /><ForClubsActions /></header>
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-8 sm:px-6 sm:pb-24 sm:pt-14 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
        <div>
          <h1 className="text-[2.5rem] font-semibold leading-[1.05] tracking-tight sm:text-6xl">Run your club on Courtly.</h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed opacity-85">Players book tables, classes and 1-1 coaching by themselves, and pay with credits, a membership or a card. You see the floor, the day and the money at a glance.</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Button asChild size="lg" variant="outline" className={onInkPrimary}><Link href={CLUB_SIGNUP_PATH}>Set up your club<ArrowRight size={18} aria-hidden /></Link></Button>
            <Button asChild size="lg" variant="ghost" className={onInkSecondary}><Link href={CLUB_LOGIN_PATH}>Club sign in</Link></Button>
          </div>
          <p className="mt-5 text-sm opacity-75">Free to use. Courtly takes no fee from your bookings.</p>
        </div>
        <figure aria-hidden="true" className="relative mx-auto w-full max-w-md">
          <ClubFloorArt className="opacity-90" />
          <div className="-mt-12 ml-auto w-[85%] rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl sm:-mt-16">
            <p className="text-sm font-semibold">Tonight</p>
            <ul className="mt-3 divide-y divide-line">{evening.map(row => <li key={row.time} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2.5 text-sm">
              <span className="font-semibold">{row.time} <span className="font-normal text-muted">· {row.what}</span></span><span className="text-brand">{row.state}</span>
            </li>)}</ul>
          </div>
        </figure>
      </section>
    </div>

    <main id="for-clubs-content" tabIndex={-1} className="mx-auto max-w-6xl px-4 outline-none sm:px-6">
      <section className="pt-16 sm:pt-24" aria-labelledby="what-you-get">
        <h2 id="what-you-get" className="max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">Everything the front desk does, in one place</h2>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-muted">Built for table tennis clubs in Singapore: tables by the half hour, classes, coaching and the money that goes with them.</p>
        <ul className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{features.map(({ icon: Icon, title, text }) => <li key={title} className="rounded-3xl border border-line bg-surface p-6">
          <span className="grid size-12 place-items-center rounded-2xl bg-brand-soft text-brand"><Icon size={22} aria-hidden /></span>
          <h3 className="mt-5 text-lg font-semibold tracking-tight">{title}</h3>
          <p className="mt-2 leading-relaxed text-muted">{text}</p>
        </li>)}</ul>
      </section>

      <section className="pt-16 sm:pt-24" aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="text-3xl font-semibold tracking-tight sm:text-4xl">How it works</h2>
        <ol className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-3">{steps.map((step, index) => <li key={step.title} className="border-t-2 border-ink pt-5">
          <span className="text-sm font-semibold text-muted">Step {index + 1}</span>
          <h3 className="mt-1 text-xl font-semibold tracking-tight">{step.title}</h3>
          <p className="mt-2 leading-relaxed text-muted">{step.text}</p>
        </li>)}</ol>
      </section>

      <section className="on-ink mt-16 grid gap-8 rounded-3xl bg-ink px-6 py-10 sm:mt-24 sm:px-12 sm:py-14 lg:grid-cols-[1.4fr_1fr] lg:items-center">
        <div><h2 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Ready when you are</h2>
          <p className="mt-4 max-w-lg text-lg leading-relaxed opacity-85">Start with your club’s name and address. Your page stays private until you publish it.</p></div>
        <div className="grid gap-3 sm:flex sm:flex-wrap lg:grid">
          <Button asChild size="lg" variant="outline" className={onInkPrimary}><Link href={CLUB_SIGNUP_PATH}>Set up your club</Link></Button>
          <Button asChild size="lg" variant="ghost" className={onInkSecondary}><Link href={CLUB_LOGIN_PATH}>Club sign in</Link></Button>
        </div>
      </section>
      <p className="mt-8 text-sm leading-relaxed text-muted">Joining a club’s team? Ask its owner for an invitation. Looking for a table to play? <Link href="/clubs" className="tap-around font-semibold text-ink underline underline-offset-4">Find a club</Link></p>
    </main>
    <SiteFooter />
  </div>;
}
