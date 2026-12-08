'use client';

import Link from 'next/link';
import { BadgeCheck, Coins, CreditCard } from 'lucide-react';
import { PayAtClub } from '@/components/club/pay-at-club';
import { BuyButton } from '@/components/money/buy-button';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/surface';
import { signInHref } from '@/lib/account-security';
import { previewCoachingPrice, previewHourlyPrice, previewTablePrice } from '@/lib/booking/price-preview';
import { freeCancelText, moment, tableName, tableText } from '@/lib/booking/words';
import type { BookingTarget, ClassSession, ClubSite, Quote } from '@/lib/contract';
import { topUpValidity } from '@/lib/money-text';
import { cn, credits, duration, money, shortDate, time, timeRange } from '@/lib/utils';

/** The pieces of the confirm step. confirm-booking.tsx owns what happens. */
export type Method = Quote['methods'][number];
export const methodKey = (method: Method) => {
  if (method.method === 'PASS') return `PASS:${method.passId}`;
  if (method.method === 'BUNDLE') return `BUNDLE:${method.purchaseId}`;
  return method.method;
};
export const usable = (method: Method) => method.method !== 'CREDITS' || method.enough;

/** What the browser already knows, so a signed-out person sees the whole choice. */
export function describe(club: ClubSite, target: BookingTarget, session: ClassSession | null) {
  if (target.kind === 'CLASS') {
    const type = club.classTypes.find(item => item.id === session!.classTypeId);
    return { title: type?.name ?? 'Class', lines: [[type?.level, type?.ageGroup].filter(Boolean).join(', '), session!.coach && `With ${session!.coach.name}`].filter(Boolean) as string[], startAt: session!.startAt, endAt: session!.endAt, outletId: session!.outletId, price: session!.price, about: type?.description ?? '', coachName: session!.coach?.name ?? null };
  }
  const type = target.kind === 'COACHING' ? club.coachingTypes.find(item => item.id === target.coachingTypeId) : null;
  const minutes = type?.minutes ?? target.minutes ?? 60;
  const shared = { about: '', startAt: target.startAt, endAt: new Date(Date.parse(target.startAt) + minutes * 60_000).toISOString(), outletId: target.outletId };
  if (target.kind === 'COACHING') {
    const coach = club.coaches.find(item => item.memberId === target.memberId)!;
    const hourlyPrice = coach.hourlyPrice;
    const price = type ? previewCoachingPrice(type, coach) : hourlyPrice !== undefined ? previewHourlyPrice(hourlyPrice, minutes) : null;
    return {
      ...shared, title: type?.name ?? '1-1 coaching', lines: [`With ${coach.name}`, duration(minutes), 'Table included'],
      price, hourlyPrice, about: type?.description ?? '', coachName: coach.name,
    };
  }
  const { tableId, tierId } = target;
  const table = club.outlets.flatMap(outlet => outlet.floors).flatMap(floor => floor.tables).find(item => item.id === tableId);
  const tier = club.tiers.find(item => item.id === (table?.tierId ?? tierId));
  // Which table "any" becomes, and so its price, depends on what is free.
  return { ...shared, title: table ? tableName(table, tier?.name) : tier ? `Any free ${tier.name} table` : 'Any free table', lines: [duration(minutes)], price: tier ? previewTablePrice(tier, target.startAt, minutes, club.timezone) : null, coachName: null };
}

/** Everything that was chosen. Short on a phone, so the next step shows too. */
export function Summary({ club, title, what, startAt, endAt, outlet, price, change }: {
  club: ClubSite; title: string; what: { label: string; lines: string[]; about: string }; startAt: string; endAt: string; outlet?: ClubSite['outlets'][number]; price: string | null; /** Both null when the choice went wrong. */ change: string | null;
}) {
  return <section aria-label="Your choice" className="h-fit rounded-2xl border border-line bg-surface">
    <div className="rounded-t-2xl bg-brand px-4 py-3 text-brand-ink md:px-5 md:py-4"><p className="hidden text-sm md:block">{club.name}</p><h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1></div>
    <dl className="divide-y divide-line px-4 text-sm md:px-5 [&_dd]:text-[.9375rem] md:[&_dd]:text-base [&_dt]:text-muted max-md:[&>div]:grid max-md:[&>div]:grid-cols-[3.5rem_1fr] max-md:[&>div]:items-baseline max-md:[&>div]:gap-x-3 [&>div]:py-2 md:[&>div]:py-3.5 max-md:[&_dd]:col-start-2">
      <div><dt>When</dt><dd><span className="font-semibold md:block">{shortDate(startAt, club.timezone)}</span><span className="md:hidden">, </span>{timeRange(startAt, endAt, club.timezone)}</dd></div>
      {what.lines.length > 0 && <div className={cn(what.label === 'Length' && 'max-md:hidden!')}><dt>{what.label}</dt><dd>{what.lines.map((line, index) => <span key={line} className="md:block">{index > 0 && <span className="md:hidden">. </span>}{line}</span>)}</dd>{what.about && <dd className="whitespace-pre-line text-sm! text-muted max-md:line-clamp-2">{what.about}</dd>}</div>}
      {outlet && <div><dt>Where</dt><dd>{outlet.name}{outlet.address && <span className="block text-sm text-muted">{outlet.address}</span>}</dd></div>}
      {(price || change) && <div><dt>Price</dt><dd className="flex items-baseline justify-between gap-4"><span className="text-lg font-semibold">{price ?? 'Checking…'}</span>{change && <Link href={change} className="-my-2 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">Change</Link>}</dd></div>}
    </dl>
  </section>;
}

/** Signed out: what paying and cancelling will be like, before asking for an account. */
export function SignInFirst({ club, kind, here, startAt }: { club: ClubSite; kind: BookingTarget['kind']; here: string; startAt: string }) {
  const hours = kind === 'TABLE' ? club.rules.tableCancelHours : kind === 'CLASS' ? club.rules.classCancelHours : club.rules.coachingCancelHours;
  const until = new Date(Date.parse(startAt) - hours * 3_600_000).toISOString();
  const passes = kind === 'TABLE' && club.passPlans.length > 0;
  return <section aria-labelledby="sign-in-first">
    <h2 id="sign-in-first" className="text-xl font-semibold tracking-tight">Sign in to book</h2>
    {club.onlinePayment ? <p className="mt-1.5 text-muted">Your choice is kept. You’ll come straight back here to pay and confirm.</p>
      : <><PayAtClub club={club} use={kind} className="mt-3" /><p className="mt-4">Do you have credits{passes && ' or a membership'} here already? Then sign in. Your choice is kept, and you’ll come straight back here.</p></>}
    <div className="mt-4 grid gap-2 sm:flex"><Button asChild size="lg"><Link href={signInHref(here)}>Sign in</Link></Button><Button asChild size="lg" variant="outline"><Link href={signInHref(here, '/signup')}>Create an account</Link></Button></div>
    <p className="mt-5 text-sm text-muted">{club.onlinePayment && `Pay for this booking by card or PayNow, or use credits${passes ? ' or a membership' : ''}. `}{kind === 'COACHING' && 'Check the time with your coach before you book. '}{freeCancelText(until, club.timezone)}</p>
  </section>;
}

/** They have something at this time. A second table for friends is fine, so it
 * takes one more press, which nobody makes by reloading or going back. */
export function AlreadyThen({ overlap, kind, timezone, again, onCarryOn }: { overlap: NonNullable<Quote['overlapping']>; kind: BookingTarget['kind']; timezone: string; again: string; onCarryOn: () => void }) {
  const name = overlap.kind === 'TABLE' ? tableText(overlap.tables) ?? overlap.title : `${overlap.title}${overlap.coachName ? ` with ${overlap.coachName}` : ''}`;
  const state = overlap.status === 'AWAITING_PAYMENT' ? ' It isn’t paid yet.' : overlap.status === 'REQUESTED' ? ' It is waiting for an answer.' : '';
  return <Notice tone="warning" title="You already have a booking at this time">
    <p>{name}, {moment(overlap.startAt, timezone)} to {time(overlap.endAt, timezone)}{overlap.guestName && `, for ${overlap.guestName}`}.{state} If you came back or reloaded this page, you have what you booked and don’t need to book it again.</p>
    <div className="mt-4 flex flex-wrap gap-2"><Button asChild><Link href={`/bookings/${overlap.placeId}`}>See that booking</Link></Button>
      <Button variant="outline" onClick={onCarryOn}>{overlap.kind === 'TABLE' && kind === 'TABLE' ? 'Book another table too' : 'Book this too'}</Button><Button asChild variant="ghost"><Link href={again}>Pick another time</Link></Button></div>
  </Notice>;
}

/** Leads to every way the club can be reached. */
const AskClub = ({ club }: { club: ClubSite }) => <Link href={`/c/${club.slug}#ask-the-club`} className="font-semibold text-ink underline underline-offset-4">Ask {club.name}</Link>;

/** Offer top-ups when the balance falls short. */
export function BuyCredits({ club, kind, short, here }: { club: ClubSite; kind: BookingTarget['kind']; short: number; here: string }) {
  if (!club.onlinePayment) return <PayAtClub club={club} use={kind} className="mt-4" />;
  const packages = club.packages.filter(item => item.price > 0).sort((a, b) => Number(b.credits >= short) - Number(a.credits >= short) || a.price - b.price).slice(0, 3);
  if (!packages.length) return <p className="mt-3 text-sm text-muted">You need {credits(short)} more for this booking. <AskClub club={club} /> about buying credits.</p>;
  return <section aria-labelledby="buy-credits" className="mt-4 rounded-2xl border border-line bg-surface p-4">
    <h3 id="buy-credits" className="font-semibold">Buy credits</h3><p className="text-sm text-muted">You need {credits(short)} more. After buying credits, you’ll return here to book.</p>
    <ul className="mt-2 divide-y divide-line">{packages.map(item => <li key={item.id} className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0 text-sm"><p className="font-semibold">{credits(item.credits)}</p><p className="text-muted">{topUpValidity(item.validityDays)}</p></div>
      <BuyButton slug={club.slug} item={{ kind: 'PACKAGE', packageId: item.id }} next={here} variant="outline" className="shrink-0" aria-label={`Buy ${credits(item.credits)} for ${money(item.price, club.currency)}`}>Buy, {money(item.price, club.currency)}</BuyButton>
    </li>)}</ul>
  </section>;
}

export function MethodRow({ method, club, price, minutes, needsApproval, checked, onPick }: { method: Method; club: ClubSite; price: number; minutes: number; needsApproval: boolean; checked: boolean; onPick: () => void }) {
  const enough = usable(method);
  const { icon: Icon, label, detail } = method.method === 'CREDITS' ? {
    icon: Coins, label: `Use ${credits(price)}`, detail: `${credits(method.balance)} available. ${enough ? `${credits(method.balance - price)} left after booking.` : 'That doesn’t cover this booking.'}`,
  } : method.method === 'PASS' ? { icon: BadgeCheck, label: method.name, detail: 'Your membership covers this. Nothing to pay.' }
    : method.method === 'BUNDLE' ? {
      icon: BadgeCheck,
      label: `Use ${method.remainingMinutes === undefined ? '1 session' : duration(minutes)} from your ${method.tierName} bundle`,
      detail: method.remainingMinutes === undefined ? `${method.remaining} ${method.remaining === 1 ? 'session' : 'sessions'} available. This booking uses one.`
        : `${duration(method.remainingMinutes)} available. ${method.remainingMinutes === minutes ? 'This booking uses the remaining time.' : `${duration(method.remainingMinutes - minutes)} left after booking.`}`,
    }
    : { icon: CreditCard, label: `Pay ${money(price, club.currency)} for this booking`, detail: needsApproval ? 'Pay by card or PayNow after approval.' : 'Pay by card or PayNow on the next page.' };
  return <label className={cn('flex items-center gap-3.5 rounded-2xl border p-4 font-normal transition-colors', checked ? 'border-brand bg-brand-soft' : enough ? 'border-line bg-surface hover:bg-sunken' : 'cursor-not-allowed border-line bg-sunken')}>
    <input type="radio" name="method" checked={checked} disabled={!enough} onChange={onPick} />
    <span className="min-w-0 flex-1"><span className="block text-base font-semibold">{label}</span><span className="block text-muted">{detail}</span></span><Icon size={20} aria-hidden className="shrink-0 text-muted" />
  </label>;
}
