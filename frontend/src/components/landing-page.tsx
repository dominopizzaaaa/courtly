import Link from 'next/link';
import { ArrowRight, Building2, Check, ClipboardList, MapPin, UsersRound } from 'lucide-react';
import { COURTLY_CONTACT_EMAIL, POLICY_DOCUMENTS } from '@/lib/policies';
import { CourtlyLogo } from './courtly-logo';

const primary = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition';

// Describe only what the product does today. No customers, numbers, prices or
// quotes belong here unless they are real and current.
const audiences = [
  {
    id: 'clubs', icon: Building2, title: 'For clubs and academies', action: 'Set up your club', href: '/signup?as=club',
    summary: 'Run the whole schedule from one workspace, at your own venues and at partner ones.',
    points: [
      'A booking page to share, showing only the times your coaches are free',
      'Private and group classes, with waitlists when a group is full',
      'Class packages, payments received and what is still unpaid',
      'Staff access limited to the tools each person needs',
    ],
  },
  {
    id: 'coaches', icon: ClipboardList, title: 'For coaches', action: 'Create a coach account', href: '/signup?as=coach',
    summary: 'One account that goes with you to every club you teach at.',
    points: [
      'Your classes, students and travel gaps for the day',
      'Accept or decline the classes a club gives you',
      'Set the hours you teach and block out time away',
      'Take attendance and share feedback after each session',
    ],
  },
  {
    id: 'players', icon: UsersRound, title: 'For players and parents', action: 'Create a player account', href: '/signup?as=player',
    summary: 'Find a class, book it, and keep every club’s sessions in one list.',
    points: [
      'Search clubs, coaches and open times by sport',
      'Suggest a new time when plans change, and the coach replies',
      'See coach feedback, progress and remaining package credits',
      'Parents use their own account, with a separate profile for each child',
    ],
  },
] as const;

const steps = [
  ['The club sets the rules', 'It adds its classes, coaches, venues and teaching hours once.'],
  ['The player picks a time', 'The booking page offers times that fit the coach’s hours, their other classes and the travel in between.'],
  ['Everyone sees the same plan', 'The session appears for the club, the coach and the player. Moving it needs a yes from both sides.'],
] as const;

const exampleDay = [
  { time: '9:00', title: 'Private tennis', detail: '1 player · Outdoor courts', state: 'Confirmed', bar: 'bg-[#c4d69d]' },
  { time: '11:00', title: 'Junior badminton group', detail: '5 of 6 places · Sports hall', state: 'Confirmed', bar: 'bg-[#b2cbd1]' },
  { time: '15:30', title: 'Padel for beginners', detail: '2 players · Partner venue', state: 'Awaiting venue', bar: 'bg-[#ddc7a0]' },
] as const;

export function LandingPage() {
  return <div className="min-h-screen bg-[#f7f8f5] text-[#1c3029]">
    <a href="#landing-content" className="sr-only fixed left-3 top-3 z-50 rounded-lg bg-white px-4 py-3 font-semibold text-[#174c3c] shadow-lg focus:not-sr-only">Skip to content</a>
    <div className="bg-[#174c3c] text-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-4 sm:px-8 sm:py-6">
        <Link href="/" aria-label="Courtly home" className="inline-flex min-h-11 items-center"><CourtlyLogo light /></Link>
        <nav aria-label="Account" className="flex items-center gap-1 sm:gap-3">
          <Link href="/login" className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-white hover:bg-white/10">Sign in</Link>
          <Link href="/signup" className="hidden min-h-11 items-center rounded-xl bg-white px-4 text-sm font-semibold text-[#174c3c] hover:bg-[#eef4e6] sm:inline-flex">Create account</Link>
        </nav>
      </header>

      <section aria-labelledby="landing-title" className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-16 pt-10 sm:px-8 sm:pb-24 sm:pt-16 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div>
          <h1 id="landing-title" className="!text-[40px] !font-medium !leading-[1.1] !tracking-[-1.6px] sm:!text-[60px] sm:!tracking-[-2.4px]">Less time arranging.<br />More time <span className="text-[#c5d7a1]">on court.</span></h1>
          <p className="!mt-6 max-w-lg text-base leading-relaxed text-[#d3e0d0] sm:text-lg">Courtly is the booking platform for racket-sport coaching. Clubs, coaches, players and parents all work from the same schedule.</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/signup" className={`${primary} bg-[#d6e7b7] text-[#143f31] hover:bg-[#e3f0ca]`}>Create an account<ArrowRight size={16} aria-hidden="true" /></Link>
            <Link href="/login" className={`${primary} border border-white/30 text-white hover:bg-white/10`}>Sign in</Link>
          </div>
        </div>
        <figure className="m-0 rounded-3xl border border-white/15 bg-[#245945] p-5 sm:p-7">
          <figcaption className="flex items-baseline justify-between gap-3 text-sm"><span className="font-semibold">A club’s day in Courtly</span><span className="text-[#c8d9c6]">Example</span></figcaption>
          <ul className="mt-4">{exampleDay.map(item => <li key={item.time} className="flex items-center gap-3 border-t border-white/10 py-4 last:pb-0">
            <span className="w-11 shrink-0 text-sm text-[#d3e0d0]">{item.time}</span>
            <span aria-hidden="true" className={`h-10 w-1 shrink-0 rounded-full ${item.bar}`} />
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{item.title}</span><span className="mt-1 flex items-center gap-1.5 text-xs text-[#c8d9c6]"><MapPin size={12} aria-hidden="true" className="shrink-0" />{item.detail}</span></span>
            <span className="hidden shrink-0 rounded-full border border-white/15 px-2.5 py-1 text-xs text-[#dce7d4] min-[420px]:block">{item.state}</span>
          </li>)}</ul>
        </figure>
      </section>
    </div>

    <main id="landing-content">
      <section aria-labelledby="landing-audiences" className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
        <h2 id="landing-audiences" className="max-w-2xl !text-[28px] !font-medium !leading-tight !tracking-[-0.9px] sm:!text-[38px]">One place, three ways to use it</h2>
        <div className="mt-10 grid gap-5 lg:grid-cols-3">{audiences.map(audience => <article key={audience.id} className="flex flex-col rounded-3xl border border-[#dfe6da] bg-white p-6 sm:p-8">
          <audience.icon size={26} strokeWidth={1.6} aria-hidden="true" className="text-[#4f7048]" />
          <h3 className="!mt-5 text-xl tracking-[-0.4px] text-[#1f4433]">{audience.title}</h3>
          <p className="!mt-2 text-[15px] leading-relaxed text-[#52625a]">{audience.summary}</p>
          <ul className="mt-5 flex-1 space-y-3">{audience.points.map(point => <li key={point} className="flex gap-2.5 text-sm leading-relaxed text-[#33493e]"><Check size={16} aria-hidden="true" className="mt-1 shrink-0 text-[#4f7048]" />{point}</li>)}</ul>
          <Link href={audience.href} className={`${primary} mt-7 border border-[#cbd9c3] text-[#1f4b39] hover:bg-[#eef4e8]`}>{audience.action}<ArrowRight size={15} aria-hidden="true" /></Link>
        </article>)}</div>
      </section>

      <section aria-labelledby="landing-steps" className="border-y border-[#dfe7d8] bg-[#edf3e6]">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
          <h2 id="landing-steps" className="!text-[28px] !font-medium !leading-tight !tracking-[-0.9px] sm:!text-[38px]">How a booking works</h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3">{steps.map(([title, detail], index) => <li key={title}>
            <span aria-hidden="true" className="grid h-10 w-10 place-items-center rounded-full bg-[#174c3c] text-sm font-semibold text-[#d6e7b7]">{index + 1}</span>
            <h3 className="!mt-4 text-lg text-[#1f4433]">{title}</h3>
            <p className="!mt-2 max-w-sm text-[15px] leading-relaxed text-[#4c5f51]">{detail}</p>
          </li>)}</ol>
        </div>
      </section>

      <section aria-labelledby="landing-start" className="mx-auto max-w-6xl px-5 py-16 text-center sm:px-8 sm:py-24">
        <h2 id="landing-start" className="!text-[28px] !font-medium !leading-tight !tracking-[-0.9px] sm:!text-[38px]">Ready when you are</h2>
        <p className="!mx-auto !mt-3 max-w-md text-[15px] leading-relaxed text-[#52625a]">Has a club sent you a booking link or an invitation? Open that link and it will bring you to the right place.</p>
        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <Link href="/signup" className={`${primary} bg-[#174c3c] text-white hover:bg-[#103e2f]`}>Create an account<ArrowRight size={16} aria-hidden="true" /></Link>
          <Link href="/login" className={`${primary} border border-[#cbd9c3] bg-white text-[#1f4b39] hover:bg-[#eef4e8]`}>Sign in</Link>
        </div>
      </section>
    </main>

    <footer className="border-t border-[#dfe6da] bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-5 px-5 py-9 sm:px-8 lg:flex-row lg:items-center lg:justify-between">
        <CourtlyLogo />
        <nav aria-label="Legal and security" className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-[#45634c]">
          {POLICY_DOCUMENTS.map(document => <Link key={document.key} href={document.path} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{document.shortTitle}</Link>)}
          <Link href="/security" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">Report a security issue</Link>
          <a href={`mailto:${COURTLY_CONTACT_EMAIL}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">Contact</a>
        </nav>
      </div>
    </footer>
  </div>;
}
