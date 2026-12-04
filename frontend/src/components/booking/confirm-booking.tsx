'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BadgeCheck, Coins, CreditCard } from 'lucide-react';
import { coachingPrice } from './coaching-chooser';
import { BuyButton } from '@/components/money/buy-button';
import { SessionLoading } from '@/components/shell/require-sign-in';
import { Button } from '@/components/ui/button';
import { CheckRow, Field } from '@/components/ui/form';
import { Card, EmptyState, Loading, LoadError, Notice } from '@/components/ui/surface';
import { signInHref } from '@/lib/account-security';
import { ApiError, apiPost, errorCode, errorMessage, query } from '@/lib/api';
import { chooseAgainHref, readConfirmTarget } from '@/lib/booking/choices';
import { previewTablePrice } from '@/lib/booking/price-preview';
import { approvalText, creditUseWords, freeCancelText, packagesFor, passNotCovering, tableName } from '@/lib/booking/words';
import type { BookingTarget, ClassSession, ClubSite, CreateBookingInput, MyBooking, Quote, Wallet } from '@/lib/contract';
import { creditUseLabel } from '@/lib/credit-use';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { cn, credits, duration, money, shortDate, timeRange } from '@/lib/utils';

type Method = Quote['methods'][number];
/** `placeId` when they already have this booking themselves. */
type Failure = { message: string; taken: boolean; placeId: string | null };
const failureOf = (cause: unknown): Failure => ({
  message: errorMessage(cause), taken: errorCode(cause) === 'SLOT_TAKEN',
  placeId: errorCode(cause) === 'ALREADY_YOURS' && cause instanceof ApiError ? (cause.details as { placeId: string }).placeId : null,
});
const methodKey = (method: Method) => method.method === 'PASS' ? `PASS:${method.passId}` : method.method;
const usable = (method: Method) => method.method !== 'CREDITS' || method.enough;

/** The one last step for a table, a class and a 1-1: everything that was chosen,
 * what it costs, how to pay, and what happens if plans change. */
export function ConfirmBooking({ club }: { club: ClubSite }) {
  const params = useSearchParams();
  const address = params.toString();
  const choice = useMemo(() => readConfirmTarget(new URLSearchParams(address), club), [address, club]);
  if (!choice) return <EmptyState title="This link is missing something" action={<Button asChild><Link href={`/c/${club.slug}`}>Go to {club.name}</Link></Button>}>Start again from the club’s page.</EmptyState>;
  return choice.target.kind === 'CLASS' ? <ConfirmClass club={club} date={choice.date} target={choice.target} /> : <Confirm key={address} club={club} date={choice.date} target={choice.target} session={null} />;
}

function ConfirmClass({ club, date, target }: { club: ClubSite; date: string; target: Extract<BookingTarget, { kind: 'CLASS' }> }) {
  const sessions = useApi<ClassSession[]>(`/public/clubs/${club.slug}/classes${query({ from: date, days: 1 })}`);
  if (sessions.loading) return <Loading />;
  if (!sessions.data) return <LoadError message={sessions.error ?? ''} retry={() => void sessions.reload()} />;
  const session = sessions.data.find(item => item.bookingId === target.bookingId);
  if (!session) return <EmptyState title="This class date isn’t on any more" action={<Button asChild><Link href={chooseAgainHref(club.slug, target, date)}>See the timetable</Link></Button>}>The club may have moved or cancelled it.</EmptyState>;
  return <Confirm key={session.bookingId} club={club} date={date} target={target} session={session} />;
}

/** What the browser already knows, so a signed-out person sees the whole choice. */
function describe(club: ClubSite, target: BookingTarget, session: ClassSession | null) {
  if (target.kind === 'CLASS') {
    const type = club.classTypes.find(item => item.id === session!.classTypeId);
    return { title: type?.name ?? 'Class', lines: [[type?.level, type?.ageGroup].filter(Boolean).join(', '), session!.coach && `With ${session!.coach.name}`].filter(Boolean) as string[], startAt: session!.startAt, endAt: session!.endAt, outletId: session!.outletId, price: session!.price, priceFrom: null, about: type?.description ?? '', coachName: session!.coach?.name ?? null };
  }
  const type = target.kind === 'COACHING' ? club.coachingTypes.find(item => item.id === target.coachingTypeId)! : null;
  const coach = target.kind === 'COACHING' ? club.coaches.find(item => item.memberId === target.memberId)! : null;
  const minutes = type?.minutes ?? (target as Extract<BookingTarget, { kind: 'TABLE' }>).minutes;
  const shared = { priceFrom: null as number | null, about: '', startAt: target.startAt, endAt: new Date(Date.parse(target.startAt) + minutes * 60_000).toISOString(), outletId: target.outletId };
  if (type && coach) return { ...shared, title: type.name, lines: [`With ${coach.name}`, 'Table included'], price: coachingPrice(type, coach.memberId), coachName: coach.name };
  const { tableId, tierId } = target as Extract<BookingTarget, { kind: 'TABLE' }>;
  const table = club.outlets.flatMap(outlet => outlet.floors).flatMap(floor => floor.tables).find(item => item.id === tableId);
  const tier = club.tiers.find(item => item.id === (table?.tierId ?? tierId));
  // Which table "any" becomes is decided after signing in.
  const here = club.outlets.find(outlet => outlet.id === target.outletId)?.floors.flatMap(floor => floor.tables).map(item => item.tierId) ?? [];
  const prices = tier ? [] : club.tiers.filter(item => here.includes(item.id)).map(item => previewTablePrice(item, target.startAt, minutes, club.timezone));
  return { ...shared, priceFrom: prices.length ? Math.min(...prices) : null, title: table ? tableName(table, tier?.name) : tier ? `Any free ${tier.name} table` : 'Any free table', lines: [duration(minutes)].filter(Boolean) as string[], price: tier ? previewTablePrice(tier, target.startAt, minutes, club.timezone) : null, coachName: null };
}

function Confirm({ club, date, target, session }: { club: ClubSite; date: string; target: BookingTarget; session: ClassSession | null }) {
  const { me, refresh } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const here = `${pathname}?${params}`;
  const [quote, setQuote] = useState<Quote | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Someone who has a place already can only be here for another person.
  const hasPlace = Boolean(session?.myPlaceStatus);
  const [forOther, setForOther] = useState(hasPlace);
  const [guestName, setGuestName] = useState('');
  const [guestAge, setGuestAge] = useState('');
  const [guestError, setGuestError] = useState<{ name?: string; age?: string }>({});
  const [busy, setBusy] = useState(false);
  // One key per exact request: a retry after a lost answer can never book twice.
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const turn = useRef(0);

  const loadQuote = useCallback(async () => {
    const current = ++turn.current;
    try {
      const next = await apiPost<Quote>(`/clubs/${club.slug}/quote`, { target });
      if (current === turn.current) { setQuote(next); setFailure(null); }
      return next;
    } catch (cause) {
      if (current === turn.current) { setQuote(null); setFailure(failureOf(cause)); }
      return null;
    }
  }, [club.slug, target]);
  const userId = me?.user.id;
  useEffect(() => { if (userId) void loadQuote(); }, [userId, loadQuote]);

  const known = describe(club, target, session);
  const outlet = club.outlets.find(item => item.id === known.outletId);
  const startAt = quote?.startAt ?? known.startAt;
  const endAt = quote?.endAt ?? known.endAt;
  const price = quote?.price ?? known.price;
  const tierName = (table: { tierId: string }) => club.tiers.find(tier => tier.id === table.tierId)?.name;
  const methods = quote?.methods ?? [];
  const method = methods.find(item => methodKey(item) === picked && usable(item)) ?? methods.find(usable) ?? null;
  const creditsMethod = methods.find(item => item.method === 'CREDITS');
  // Only needed to explain why some of their credits don't count here.
  const wallet = useApi<Wallet>(userId ? `/clubs/${club.slug}/wallet` : null);
  const again = chooseAgainHref(club.slug, target, date);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quote || !method || busy) return;
    const age = guestAge.trim() ? Number(guestAge) : null;
    const errors = forOther ? {
      ...(guestName.trim().length < 2 && { name: 'Type their name.' }),
      ...(age !== null && !(Number.isInteger(age) && age >= 1 && age <= 120) && { age: 'Type their age in years, or leave it empty.' }),
    } : {};
    setGuestError(errors);
    if (Object.keys(errors).length) { event.currentTarget.querySelector<HTMLInputElement>(errors.name ? '[name=guest-name]' : '[name=guest-age]')?.focus(); return; }
    const request: Omit<CreateBookingInput, 'idempotencyKey'> = {
      // Book the very table that was shown, even when it was picked for them.
      target: target.kind === 'TABLE' && quote.table ? { ...target, tableId: quote.table.id } : target,
      method: method.method, ...(method.method === 'PASS' && { passId: method.passId }), expectedPrice: quote.price,
      ...(forOther && { guest: { name: guestName.trim(), age } }),
    };
    const body = JSON.stringify(request);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setBusy(true); setNotice(null);
    try {
      const booking = await apiPost<MyBooking>(`/clubs/${club.slug}/bookings`, { ...request, idempotencyKey: attempt.current.key } satisfies CreateBookingInput);
      void refresh();
      router.push(booking.status === 'AWAITING_PAYMENT' && booking.orderId ? `/orders/${booking.orderId}` : `/bookings/${booking.placeId}?new=1`);
    } catch (cause) {
      setBusy(false);
      const code = errorCode(cause);
      if (code === 'SLOT_TAKEN') {
        const next = target.kind === 'TABLE' && !target.tableId ? await loadQuote() : null;
        if (next?.table) setNotice(`${quote.table ? tableName(quote.table, tierName(quote.table)) : 'That table'} was just taken. ${tableName(next.table, tierName(next.table))} is free instead. Check it, then book.`);
        else setFailure(failureOf(cause));
      } else if (code === 'ALREADY_YOURS') { setFailure(failureOf(cause)); } else if (code === 'QUOTE_CHANGED' || code === 'NOT_ENOUGH_CREDITS') {
        const [next] = await Promise.all([loadQuote(), wallet.reload()]);
        if (next) setNotice(code === 'NOT_ENOUGH_CREDITS' ? 'You don’t have enough credits for this any more. Buy more or pay another way.'
          : next.price === quote.price ? 'The details of this booking changed. Check them, then book.' : `The price changed from ${money(quote.price, club.currency)} to ${money(next.price, club.currency)}. Check it, then book.`);
      } else setNotice(errorMessage(cause));
    }
  }

  const summary = <Card className="h-fit p-0">
    <div className="rounded-t-2xl bg-brand px-5 py-4 text-brand-ink"><p className="text-sm">{club.name}</p><h1 className="text-2xl font-semibold tracking-tight">{quote?.table ? tableName(quote.table, tierName(quote.table)) : known.title}</h1></div>
    <dl className="divide-y divide-line px-5 text-sm [&_dd]:mt-0.5 [&_dd]:text-base [&_dt]:text-muted [&>div]:py-3.5">
      {known.lines.length > 0 && <div><dt>{target.kind === 'TABLE' ? 'Length' : 'What'}</dt>{known.lines.map(line => <dd key={line}>{line}</dd>)}{known.about && <dd className="whitespace-pre-line text-sm text-muted">{known.about}</dd>}</div>}
      <div><dt>When</dt><dd className="font-semibold">{shortDate(startAt, club.timezone)}</dd><dd>{timeRange(startAt, endAt, club.timezone)}</dd></div>
      {outlet && <div><dt>Where</dt><dd>{outlet.name}</dd>{outlet.address && <dd className="text-muted">{outlet.address}</dd>}</div>}
      {(price ?? known.priceFrom) !== null && <div className="flex items-baseline justify-between"><dt>Price</dt><dd className="text-xl font-semibold">{price === null && <span className="text-base font-normal">from </span>}{money((price ?? known.priceFrom)!, club.currency)}</dd></div>}
    </dl>
    {!failure && <p className="border-t border-line px-5 py-3.5 text-sm"><Link href={again} className="inline-flex min-h-9 items-center font-semibold underline underline-offset-4">Change</Link></p>}
  </Card>;

  return <div className="grid items-start gap-6 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] md:gap-10">
    {summary}
    {failure ? <Notice tone="warning" title={failure.placeId ? 'You already have this' : failure.taken ? 'Someone took that time' : 'This can’t be booked right now'}>
      <p>{failure.message}</p><div className="mt-4 flex flex-wrap gap-2">{failure.placeId && <Button asChild><Link href={`/bookings/${failure.placeId}`}>See your booking</Link></Button>}
        <Button asChild variant={failure.placeId ? 'outline' : 'default'}><Link href={again}>{failure.taken || failure.placeId ? 'Pick another time' : 'Go back'}</Link></Button>{!failure.taken && !failure.placeId && <Button variant="outline" onClick={() => void loadQuote()}>Try again</Button>}</div>
    </Notice>
      : me === undefined ? <SessionLoading /> : me === null ? <section aria-labelledby="sign-in-first">
        <h2 id="sign-in-first" className="text-xl font-semibold tracking-tight">Sign in to book</h2>
        <p className="mt-1.5 text-muted">Your choice is kept. You’ll come straight back here to pay and confirm.</p>
        <div className="mt-5 grid gap-2 sm:flex"><Button asChild size="lg"><Link href={signInHref(here)}>Sign in</Link></Button><Button asChild size="lg" variant="outline"><Link href={signInHref(here, '/signup')}>Create an account</Link></Button></div>
      </section>
        : !quote ? <Loading label="Checking the price…" /> : <form onSubmit={event => void submit(event)} noValidate className="space-y-7">
          <div aria-live="polite">{notice && <Notice tone="warning">{notice}</Notice>}</div>
          <section aria-labelledby="who"><h2 id="who" className="mb-3 text-lg font-semibold tracking-tight">Who is it for</h2>
            {hasPlace ? <p className="text-muted">You have a place in this class yourself. This one is for someone else, for example your child. You pay and get the messages.</p>
              : <CheckRow label="This is for someone else" hint="For example your child. You still pay and get the messages." checked={forOther} onChange={event => setForOther(event.target.checked)} />}
            {forOther && <div className="mt-4 space-y-3 rounded-2xl border border-line bg-surface p-4"><div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
              <Field label="Their name" error={guestError.name}><input name="guest-name" value={guestName} onChange={event => { setGuestName(event.target.value); setGuestError(current => ({ ...current, name: undefined })); }} maxLength={120} autoComplete="off" /></Field>
              <Field label="Their age, if a child" error={guestError.age}><input name="guest-age" value={guestAge} onChange={event => { setGuestAge(event.target.value); setGuestError(current => ({ ...current, age: undefined })); }} inputMode="numeric" maxLength={3} autoComplete="off" /></Field>
            </div><p className="text-sm text-muted">The club and coach see this. By booking, you confirm that you may share it and, for a child, that you are their parent or guardian or have that person’s permission.</p></div>}
          </section>
          <fieldset><legend className="mb-3 text-lg font-semibold tracking-tight">How to pay</legend><div className="space-y-2">
            {methods.map(item => <MethodRow key={methodKey(item)} method={item} club={club} price={quote.price} kind={target.kind} total={wallet.data?.balance ?? null} needsApproval={quote.needsApproval !== null} checked={item === method} onPick={() => setPicked(methodKey(item))} />)}
          </div>
            {target.kind === 'TABLE' && !methods.some(item => item.method === 'PASS') && wallet.data?.passes.map(pass => <p key={pass.id} className="mt-3 text-sm text-muted">{passNotCovering(pass, club.tiers)}</p>)}
            {creditsMethod && !creditsMethod.enough && <BuyCredits club={club} kind={target.kind} short={quote.price - creditsMethod.balance} here={here} />}
            {!method && !creditsMethod && <p className="text-sm text-muted">This club isn’t taking online payment, and you have no credits or membership here. <AskClub club={club} /> how to pay.</p>}
          </fieldset>
          {quote.needsApproval && <Notice title="This is a request">{approvalText(quote.needsApproval, known.coachName, method?.method ?? null)}</Notice>}
          <div className="border-t border-line pt-5">
            <p className="mb-4 text-sm text-muted">{freeCancelText(quote.freeCancelUntil, club.timezone)}</p>
            <Button type="submit" size="lg" className="w-full sm:w-auto" busy={busy} disabled={!method}>{submitLabel(quote, method, club.currency)}</Button>
          </div>
        </form>}
  </div>;
}

function submitLabel(quote: Quote, method: Method | null, currency: string) {
  if (!method) return quote.needsApproval ? 'Send request' : 'Book';
  if (method.method === 'CARD') return quote.needsApproval ? 'Send request' : `Go to payment, ${money(quote.price, currency)}`;
  const verb = quote.needsApproval ? 'Send request' : 'Book';
  return method.method === 'PASS' ? `${verb} with membership` : `${verb} for ${credits(quote.price)}`;
}

/** Leads to every way the club can be reached. */
const AskClub = ({ club }: { club: ClubSite }) => <Link href={`/c/${club.slug}#ask-the-club`} className="font-semibold text-ink underline underline-offset-4">Ask {club.name}</Link>;

/** Packages that would pay for this, when credits run short. */
function BuyCredits({ club, kind, short, here }: { club: ClubSite; kind: BookingTarget['kind']; short: number; here: string }) {
  const packages = club.onlinePayment ? packagesFor(club.packages, kind).sort((a, b) => Number(b.credits >= short) - Number(a.credits >= short) || a.price - b.price).slice(0, 3) : [];
  if (!packages.length) return <p className="mt-3 text-sm text-muted">You need {credits(short)} more to use credits for this. <AskClub club={club} /> how to get them.</p>;
  return <section aria-labelledby="buy-credits" className="mt-4 rounded-2xl border border-line bg-surface p-4">
    <h3 id="buy-credits" className="font-semibold">Buy credits for {creditUseWords[kind]}</h3><p className="text-sm text-muted">You need {credits(short)} more.</p>
    <ul className="mt-2 divide-y divide-line">{packages.map(item => <li key={item.id} className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0 text-sm"><p className="font-semibold">{item.name}</p><p className="text-muted">{[credits(item.credits), creditUseLabel(item.usableFor)].filter(Boolean).join('. ')}</p></div>
      <BuyButton slug={club.slug} item={{ kind: 'PACKAGE', packageId: item.id }} next={here} variant="outline" className="shrink-0" aria-label={`Buy ${item.name} for ${money(item.price, club.currency)}`}>Buy, {money(item.price, club.currency)}</BuyButton>
    </li>)}</ul>
  </section>;
}

/** Says which credits count when some are limited to other things. */
function creditsHeld(balance: number, total: number | null, kind: BookingTarget['kind']) {
  return total !== null && total !== balance ? `You have ${credits(balance)} you can use for ${creditUseWords[kind]}, out of ${credits(total)} in all` : `You have ${credits(balance)}`;
}

function MethodRow({ method, club, price, kind, total, needsApproval, checked, onPick }: { method: Method; club: ClubSite; price: number; kind: BookingTarget['kind']; total: number | null; needsApproval: boolean; checked: boolean; onPick: () => void }) {
  const enough = usable(method);
  const { icon: Icon, label, detail } = method.method === 'CREDITS' ? {
    icon: Coins, label: `Credits, ${credits(price)}`, detail: `${creditsHeld(method.balance, total, kind)}. ${enough ? `${credits(method.balance - price)} left after this.` : 'That isn’t enough.'}`,
  } : method.method === 'PASS' ? { icon: BadgeCheck, label: method.name, detail: 'Your membership covers this. Nothing to pay.' }
    : { icon: CreditCard, label: `Card or PayNow, ${money(price, club.currency)}`, detail: needsApproval ? `You pay ${club.name} after the answer is yes.` : `You pay ${club.name} on the next page.` };
  return <label className={cn('flex items-center gap-3.5 rounded-2xl border p-4 font-normal transition-colors', checked ? 'border-brand bg-brand-soft' : enough ? 'border-line bg-surface hover:bg-sunken' : 'cursor-not-allowed border-line bg-sunken')}>
    <input type="radio" name="method" checked={checked} disabled={!enough} onChange={onPick} />
    <span className="min-w-0 flex-1"><span className="block text-base font-semibold">{label}</span><span className="block text-muted">{detail}</span></span><Icon size={20} aria-hidden className="shrink-0 text-muted" />
  </label>;
}
