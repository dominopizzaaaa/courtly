'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ArrowRight, Plus, Store } from 'lucide-react';
import { CourtlyLogo } from '@/components/courtly-logo';
import { Button } from '@/components/ui/button';
import { Loading } from '@/components/ui/surface';
import type { Me } from '@/lib/contract';
import { usesClubTools, useSession } from '@/lib/session';
import { AccountMenu } from './account-menu';
import { ClubMark, StatusPill } from './club-identity';
import { roleWord } from './club-nav';
import { RequireSignIn } from './require-sign-in';
import { SkipLink } from './skip-link';

/** `/manage`: where someone who runs several clubs picks one. One club opens straight away. */
export function ClubPicker() {
  return <RequireSignIn><Picker /></RequireSignIn>;
}

function Picker() {
  const { me } = useSession();
  const router = useRouter();
  const clubs = me?.clubs.filter(usesClubTools) ?? [];
  const only = clubs.length === 1 ? `/manage/${clubs[0]!.slug}` : null;
  useEffect(() => { if (only) router.replace(only); }, [only, router]);
  if (!me || only) return <Loading />;
  return <div className="min-h-dvh bg-canvas">
    <SkipLink to="club-page-content" />
    <header className="bg-ink text-white">
      <div className="mx-auto flex min-h-16 max-w-5xl items-center gap-3 px-4 sm:px-8">
        <Link href="/manage" aria-label="Courtly club tools" className="mr-auto flex min-h-11 items-center rounded-xl focus-visible:outline-white"><CourtlyLogo light /></Link>
        <AccountMenu onInk />
      </div>
      <div className="mx-auto max-w-5xl px-4 pb-10 pt-6 sm:px-8 sm:pb-14 sm:pt-10">
        <p className="text-sm font-semibold uppercase tracking-wider text-white/60">Club tools</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Your clubs</h1>
        <p className="mt-2 max-w-xl text-white/75">{clubs.length ? 'Pick a club to open its calendar, players, sales and setup.' : 'You don’t run a club on Courtly yet.'}</p>
      </div>
    </header>
    <main id="club-page-content" tabIndex={-1} className="mx-auto -mt-6 max-w-5xl px-4 pb-16 outline-none sm:px-8">
      {clubs.length ? <ClubCards me={me} /> : <NoClubs />}
    </main>
  </div>;
}

function ClubCards({ me }: { me: Me }) {
  return <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
    {me.clubs.filter(usesClubTools).map(club => <li key={club.slug}>
      <Link href={`/manage/${club.slug}`} className="group flex h-full items-center gap-4 rounded-2xl border border-line bg-surface p-5 shadow-sm transition hover:border-ink/30 hover:shadow-md">
        <ClubMark club={club} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold leading-snug wrap-anywhere">{club.name}</span>
          <span className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-muted">{roleWord(club)}<StatusPill status={club.status} /></span>
        </span>
        <ArrowRight size={20} aria-hidden className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
      </Link>
    </li>)}
    <li><Link href="/for-clubs/signup" className="flex h-full min-h-24 items-center gap-4 rounded-2xl border border-dashed border-line p-5 text-muted transition hover:border-ink/30 hover:text-ink">
      <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-sunken"><Plus size={22} /></span>
      <span className="font-semibold">Set up another club</span>
    </Link></li>
  </ul>;
}

function NoClubs() {
  return <div className="rounded-2xl border border-line bg-surface px-6 py-12 text-center shadow-sm">
    <span aria-hidden className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-sunken text-ink"><Store size={24} /></span>
    <h2 className="mt-4 text-xl font-semibold tracking-tight">Run a club? Bring it to Courtly</h2>
    <p className="mx-auto mt-1.5 max-w-md text-muted">Draw your tables, set your prices and take bookings. Your team gets its own tools here.</p>
    <div className="mt-6 flex flex-wrap justify-center gap-3">
      <Button asChild><Link href="/for-clubs/signup">Set up your club</Link></Button>
      <Button asChild variant="outline"><Link href="/clubs">Book as a player</Link></Button>
    </div>
  </div>;
}
