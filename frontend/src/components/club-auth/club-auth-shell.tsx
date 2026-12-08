import Link from 'next/link';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { ClubFloorArt } from './club-floor-art';
import { CourtlyLogo } from '@/components/courtly-logo';
import { SkipLink } from '@/components/shell/skip-link';
import { CLUB_HOME_PATH } from '@/lib/club-paths';

const proof = [
  'Players book tables, classes and 1-1s by themselves',
  'Your floor, your day and your money on one screen',
  'Paid into your own Stripe account, or at the counter',
];

/** "Courtly for clubs" beside the logo, on every club surface. */
export const ClubWordmark = () => <Link href={CLUB_HOME_PATH} aria-label="Courtly for clubs" className="inline-flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
  <CourtlyLogo light /><span className="rounded-full border border-current/30 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-[.14em] opacity-80">for clubs</span>
</Link>;

/**
 * The club side's sign-in and sign-up page: a deep ink panel that says what
 * Courtly does for a club, and the form beside it. On phones the panel shrinks
 * to a band above the form. Different on purpose from the player's AuthShell.
 */
export function ClubAuthShell({ title, description, above, children }: { title: string; description?: ReactNode; above?: ReactNode; children?: ReactNode }) {
  return <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
    <SkipLink to="club-auth-content" />
    <aside className="on-ink bg-ink px-4 pb-6 pt-4 sm:px-8 lg:sticky lg:top-0 lg:flex lg:max-h-dvh lg:min-h-dvh lg:flex-col lg:overflow-y-auto lg:px-12 lg:py-10">
      <ClubWordmark />
      <p className="mt-3 max-w-md leading-relaxed opacity-80 lg:hidden">Run your tables, classes and coaches in one place.</p>
      <div className="hidden lg:mt-16 lg:block">
        <h2 className="max-w-sm text-4xl font-semibold leading-[1.1] tracking-tight">Run your club. Let players do the booking.</h2>
        <ul className="mt-8 space-y-4">{proof.map(item => <li key={item} className="flex gap-3 leading-relaxed">
          <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-brand"><Check size={15} strokeWidth={3} aria-hidden /></span><span className="opacity-90">{item}</span>
        </li>)}</ul>
      </div>
      <ClubFloorArt className="mt-auto hidden max-w-sm pt-12 lg:block" />
    </aside>
    <main id="club-auth-content" tabIndex={-1} className="px-4 py-8 outline-none sm:px-8 sm:py-12 lg:flex lg:items-center lg:justify-center lg:py-16">
      <div className="mx-auto w-full max-w-md">
        {above}
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        {description && <div className="mt-3 leading-relaxed text-muted">{description}</div>}
        {children && <div className="mt-8">{children}</div>}
      </div>
    </main>
  </div>;
}
