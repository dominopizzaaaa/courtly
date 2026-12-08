'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { AlreadyThen, BuyCredits, describe, methodKey, MethodRow, SignInFirst, Summary, usable, type Method } from './confirm-parts';
import { BuyCoachingBundle } from './buy-coaching-bundle';
import { SessionLoading } from '@/components/shell/require-sign-in';
import { Button } from '@/components/ui/button';
import { CheckRow, Field, Segmented } from '@/components/ui/form';
import { EmptyState, Loading, LoadError, Notice } from '@/components/ui/surface';
import { ApiError, apiPost, errorCode, errorMessage, query, unknownWriteMessage } from '@/lib/api';
import { chooseAgainHref, readConfirmTarget } from '@/lib/booking/choices';
import { coachBookingHref } from '@/lib/booking/coach-booking';
import { forgetGuest, useGuest } from '@/lib/booking/guest';
import { cheapestTable } from '@/lib/booking/price-preview';
import { approvalText, freeCancelText, refusedPassText, tableName } from '@/lib/booking/words';
import type { BookingTarget, ClassSession, ClubSite, CreateBookingInput, MyBooking, Quote, TableSlots } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { dateKey, duration, money } from '@/lib/utils';

/** `title` fits the reason. `placeId` when they already have this themselves.
 * `retry` when the very same choice may work in a moment. */
type Failure = { title: string; message: string; placeId: string | null; retry: boolean };
function failureOf(cause: unknown, kind: BookingTarget['kind']): Failure {
  const code = errorCode(cause);
  const message = errorMessage(cause);
  if (code === 'ALREADY_YOURS' && cause instanceof ApiError) return { title: 'You already have this', message, placeId: (cause.details as { placeId: string }).placeId, retry: false };
  if (code === 'TIME_NOT_BOOKABLE') return { title: 'That time can’t be booked', message, placeId: null, retry: false };
  if (code === 'SLOT_TAKEN') return { title: kind === 'TABLE' ? 'Someone took that time' : kind === 'CLASS' ? 'This class is full' : 'That time isn’t free any more', message, placeId: null, retry: false };
  return { title: 'This can’t be booked right now', message, placeId: null, retry: true };
}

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

function Confirm({ club, date, target, session }: { club: ClubSite; date: string; target: BookingTarget; session: ClassSession | null }) {
  const { me, refresh } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const here = `${pathname}?${params}`;
  const [quote, setQuote] = useState<Quote | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<ReactNode>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Someone who has a place already can only be here for another person.
  const hasPlace = Boolean(session?.myPlaceStatus);
  const userId = me?.user.id;
  // Clubs decide who a class suits, so a class only asks for a name.
  const asksAge = target.kind !== 'CLASS';
  const [guest, changeGuest] = useGuest(userId, `${club.slug}:${target.kind}`, hasPlace);
  const [guestError, setGuestError] = useState<{ name?: string; age?: string }>({});
  const [carriedOn, setCarriedOn] = useState(false);
  // A 1-1 is booked at once, so the player says the coach agreed (owner decision, 2026-12-08).
  const coached = target.kind === 'COACHING';
  const [agreed, setAgreed] = useState(false);
  // A coach of this club booking a table may be coaching a player then: that is a
  // 1-1 with its table included, booked from Coaching (owner decision, 2026-12-08).
  const coachHere = target.kind === 'TABLE' && Boolean(me?.clubs.some(role => role.slug === club.slug && role.isCoach));
  const [forMe, setForMe] = useState(false);
  const [busy, setBusy] = useState(false);
  // One key per exact request: a retry after a lost answer can never book twice.
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const turn = useRef(0);
  const said = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLHeadingElement>(null);

  const loadQuote = useCallback(async () => {
    const current = ++turn.current;
    try {
      const next = await apiPost<Quote>(`/clubs/${club.slug}/quote`, { target });
      if (current === turn.current) { setQuote(next); setFailure(null); }
      return next;
    } catch (cause) {
      if (current === turn.current) { setQuote(null); setFailure(failureOf(cause, target.kind)); }
      return null;
    }
  }, [club.slug, target]);
  useEffect(() => { if (userId) void loadQuote(); }, [userId, loadQuote]);
  // Bring what went wrong into view, and to a screen reader, wherever the button was.
  const wrong = notice ?? (carriedOn ? failure : null);
  useEffect(() => { if (wrong) said.current?.focus(); }, [wrong]);

  const known = describe(club, target, session);
  const outlet = club.outlets.find(item => item.id === known.outletId);
  const again = chooseAgainHref(club.slug, target, date);
  // Signed out, the public list of free tables says what "any" costs and whether it is still there.
  const slots = useApi<TableSlots>(me === null && target.kind === 'TABLE' ? `/public/clubs/${club.slug}/outlets/${target.outletId}/table-slots${query({ date: dateKey(target.startAt, club.timezone), minutes: target.minutes, tierId: target.tierId })}` : null);
  const freeIds = slots.data && (slots.data.slots.find(slot => slot.startAt === known.startAt)?.freeTableIds ?? []);
  const free = freeIds && (outlet?.floors.flatMap(floor => floor.tables) ?? []).filter(table => freeIds.includes(table.id));
  const any = free && target.kind === 'TABLE' && !target.tableId ? cheapestTable(club, free, target.startAt, target.minutes) : null;
  const gone: Failure | null = me !== null ? null
    : target.kind === 'CLASS' ? session!.placesLeft > 0 ? null : { title: 'This class is full', message: 'Please pick another date.', placeId: null, retry: false }
      : free && target.kind === 'TABLE' && !(target.tableId ? free.some(table => table.id === target.tableId) : free.length) ? { title: 'That time can’t be booked', message: target.tableId ? 'This table isn’t free at that time.' : 'No table is free at that time.', placeId: null, retry: false } : null;
  const stopped = failure ?? gone;

  const startAt = quote?.startAt ?? known.startAt;
  const endAt = quote?.endAt ?? known.endAt;
  const minutes = Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60_000);
  const price = quote?.price ?? any?.price ?? known.price;
  const tierName = (table: { tierId: string }) => club.tiers.find(tier => tier.id === table.tierId)?.name;
  const methods = quote?.methods ?? [];
  const method = methods.find(item => methodKey(item) === picked && usable(item)) ?? methods.find(usable) ?? null;
  const bundleMinutes = method?.method === 'BUNDLE' && method.remainingMinutes !== undefined ? minutes : undefined;
  const bundleUse = method?.method === 'BUNDLE' ? bundleMinutes === undefined ? '1 bundle session' : `${duration(bundleMinutes)} from your bundle` : null;
  const creditsMethod = methods.find(item => item.method === 'CREDITS');

  async function bundleBought(purchaseId: string) {
    const next = await loadQuote();
    const bundle = next?.methods.find(item => item.method === 'BUNDLE' && item.purchaseId === purchaseId);
    void refresh();
    if (bundle) setPicked(methodKey(bundle));
    toast.success(bundle ? 'Bundle purchased. You can use it for this booking.' : 'Bundle purchased. See your balance in your wallet.');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quote || !method || busy || (coached && !agreed)) return;
    const { forOther } = guest;
    const name = guest.name.trim();
    const age = asksAge && guest.age.trim() ? Number(guest.age) : null;
    const errors = forOther ? {
      ...(name.length < 2 && { name: 'Type their name.' }),
      ...(age !== null && !(Number.isInteger(age) && age >= 1 && age <= 120) && { age: 'Type their age in years, or leave it empty.' }),
    } : {};
    setGuestError(errors);
    if (Object.keys(errors).length) { event.currentTarget.querySelector<HTMLInputElement>(errors.name ? '[name=guest-name]' : '[name=guest-age]')?.focus(); return; }
    const request: Omit<CreateBookingInput, 'idempotencyKey'> = {
      // Book the very table that was shown, even when it was picked for them.
      target: target.kind === 'TABLE' && quote.table ? { ...target, tableId: quote.table.id } : target,
      method: method.method, ...(method.method === 'PASS' && { passId: method.passId }),
      ...(method.method === 'BUNDLE' && { bundlePurchaseId: method.purchaseId }), expectedPrice: quote.price,
      ...(forOther && { guest: { name, age } }), ...(coached && { agreed: true }),
    };
    const body = JSON.stringify(request);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setBusy(true); setNotice(null); setCarriedOn(true);
    try {
      const booking = await apiPost<MyBooking>(`/clubs/${club.slug}/bookings`, { ...request, idempotencyKey: attempt.current.key } satisfies CreateBookingInput);
      forgetGuest();
      void refresh();
      router.push(booking.status === 'AWAITING_PAYMENT' && booking.orderId ? `/orders/${booking.orderId}` : `/bookings/${booking.placeId}?new=1`);
    } catch (cause) {
      setBusy(false);
      const code = errorCode(cause);
      if (code === 'SLOT_TAKEN') {
        const next = target.kind === 'TABLE' && !target.tableId ? await loadQuote() : null;
        if (next?.table) setNotice(`${quote.table ? tableName(quote.table, tierName(quote.table)) : 'That table'} was just taken. ${tableName(next.table, tierName(next.table))} is free instead. Check it, then book.`);
        else setFailure(failureOf(cause, target.kind));
      } else if (code === 'ALREADY_YOURS' || code === 'TIME_NOT_BOOKABLE') { setFailure(failureOf(cause, target.kind)); } else if (code === 'QUOTE_CHANGED' || code === 'NOT_ENOUGH_CREDITS') {
        const next = await loadQuote();
        if (next) setNotice(code === 'NOT_ENOUGH_CREDITS' ? 'You no longer have enough credits for this booking. Buy credits or choose another way to pay.'
          : next.price === quote.price ? 'The details of this booking changed. Check them, then book.' : `The price changed from ${money(quote.price, club.currency)} to ${money(next.price, club.currency)}. Check it, then book.`);
      } else if (errorMessage(cause) === unknownWriteMessage) setNotice(<>We lost the connection, so we don’t know if that went through. Look in <Link href="/bookings" className="font-semibold underline underline-offset-4">My bookings</Link> first. You can also press the button again: it never books the same thing twice.</>);
      else setNotice(errorMessage(cause));
    }
  }

  const overlap = !carriedOn && quote?.overlapping;
  return <div className="grid items-start gap-6 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] md:gap-10">
    <Summary club={club} title={quote?.table ? tableName(quote.table, tierName(quote.table)) : known.title} what={{ label: target.kind === 'TABLE' ? 'Length' : 'What', lines: known.lines, about: known.about }}
      startAt={startAt} endAt={endAt} outlet={outlet} price={bundleUse ?? (price !== null ? money(price, club.currency) : !stopped && slots.error ? 'Shown before you book' : null)} change={stopped ? null : again} />
    {stopped ? <div ref={said} tabIndex={-1} className="outline-none" role="status"><Notice tone="warning" title={stopped.title}>
      <p>{stopped.message}</p><div className="mt-4 flex flex-wrap gap-2">{stopped.placeId && <Button asChild><Link href={`/bookings/${stopped.placeId}`}>See your booking</Link></Button>}
        <Button asChild variant={stopped.placeId || stopped.retry ? 'outline' : 'default'}><Link href={again}>{target.kind === 'CLASS' ? 'See other dates' : 'Pick another time'}</Link></Button>{stopped.retry && <Button onClick={() => void loadQuote()}>Try again</Button>}</div>
    </Notice></div>
      : me === undefined ? <SessionLoading /> : me === null ? <SignInFirst club={club} kind={target.kind} here={here} startAt={known.startAt} />
        : !quote ? <Loading label="Checking the price…" />
          : coachHere && !forMe && target.kind === 'TABLE' ? <CoachingQuestion href={coachBookingHref(club.slug, { outletId: target.outletId, startAt: quote.startAt, minutes: target.minutes, tableId: quote.table?.id ?? target.tableId }, club.timezone)}
            onForMe={() => { setForMe(true); requestAnimationFrame(() => form.current?.focus()); }} />
          : overlap ? <AlreadyThen overlap={overlap} kind={target.kind} timezone={club.timezone} again={again} onCarryOn={() => { setCarriedOn(true); requestAnimationFrame(() => form.current?.focus()); }} />
            : <form onSubmit={event => void submit(event)} noValidate className="space-y-7">
              <section aria-labelledby="who"><h2 id="who" ref={form} tabIndex={-1} className="mb-3 text-lg font-semibold tracking-tight outline-none">Who is it for</h2>
                {hasPlace ? <p className="text-muted">You have a place in this class yourself. This one is for someone else, for example your child. You pay and get the messages.</p>
                  : <Segmented label="Who is it for" value={guest.forOther ? 'OTHER' : 'ME'} onChange={who => changeGuest({ forOther: who === 'OTHER' })} options={[{ value: 'ME', label: 'Me' }, { value: 'OTHER', label: 'Someone else, such as my child' }]} />}
                {guest.forOther && <div className="mt-4 space-y-3 rounded-2xl border border-line bg-surface p-4"><div className={asksAge ? 'grid gap-4 sm:grid-cols-[1fr_10rem]' : undefined}>
                  <Field label="Their name" error={guestError.name}><input name="guest-name" value={guest.name} onChange={event => { changeGuest({ name: event.target.value }); setGuestError(current => ({ ...current, name: undefined })); }} maxLength={120} autoComplete="off" /></Field>
                  {asksAge && <Field label="Their age, if a child" error={guestError.age}><input name="guest-age" value={guest.age} onChange={event => { changeGuest({ age: event.target.value }); setGuestError(current => ({ ...current, age: undefined })); }} inputMode="numeric" maxLength={3} autoComplete="off" /></Field>}
                </div><p className="text-sm text-muted">{!hasPlace && 'You still pay and get the messages. '}The club and coach see this. By booking, you confirm that you may share it and, for a child, that you are their parent or guardian or have that person’s permission.</p></div>}
              </section>
              <fieldset><legend className="mb-3 text-lg font-semibold tracking-tight">How to pay</legend><div className="space-y-2">
                {methods.map(item => <MethodRow key={methodKey(item)} method={item} club={club} price={quote.price} minutes={minutes} needsApproval={quote.needsApproval !== null} checked={item === method} onPick={() => setPicked(methodKey(item))} />)}
              </div>
                {!methods.some(item => item.method === 'PASS') && quote.refusedPasses.map(item => <p key={item.pass.id} className="mt-3 text-sm text-muted">{refusedPassText(item, quote, club)}</p>)}
                {creditsMethod && !creditsMethod.enough && method?.method !== 'BUNDLE' && <BuyCredits club={club} kind={target.kind} short={quote.price - creditsMethod.balance} here={here} />}
              </fieldset>
              {target.kind === 'COACHING' && quote.bundleOffer && <BuyCoachingBundle club={club} coachingTypeId={target.coachingTypeId} sessionName={known.title} offer={quote.bundleOffer} singlePrice={quote.price} hourlyPrice={'hourlyPrice' in known ? known.hourlyPrice : undefined} disabled={busy} onBought={bundleBought} reload={loadQuote} />}
              {quote.needsApproval && <Notice title="This is a request">{approvalText(quote.needsApproval, known.coachName, method?.method ?? null)}</Notice>}
              {coached && <CheckRow name="agreed" checked={agreed} onChange={event => setAgreed(event.target.checked)} required
                label="I have checked with my coach and they agree to this booking" hint="Your booking is confirmed straight away." />}
              <div className="border-t border-line pt-5">
                <p className="mb-4 text-sm text-muted">{freeCancelText(quote.freeCancelUntil, club.timezone, undefined, method ? { method: method.method, price: quote.price, bundleMinutes } : undefined)}</p>
                <div ref={said} tabIndex={-1} aria-live="polite" className="outline-none">{notice && <Notice tone="warning" className="mb-4">{notice}</Notice>}</div>
                <Button type="submit" size="lg" className="w-full sm:w-auto" busy={busy} disabled={!method || (coached && !agreed)}>{submitLabel(quote, method, club.currency)}</Button>
              </div>
            </form>}
  </div>;
}

/** Asked before a coach pays for a table at their own club. */
function CoachingQuestion({ href, onForMe }: { href: string; onForMe: () => void }) {
  return <section aria-labelledby="coaching-question" className="space-y-4">
    <h2 id="coaching-question" className="text-lg font-semibold tracking-tight">Are you coaching a player in this slot?</h2>
    <p className="text-muted">If you are, book it as a 1-1 for your player instead. The table is included, so you don’t pay for it.</p>
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <Button asChild size="lg"><Link href={href}>Yes, book it as a 1-1</Link></Button>
      <Button size="lg" variant="outline" onClick={onForMe}>No, it’s for me</Button>
    </div>
  </section>;
}

function submitLabel(quote: Quote, method: Method | null, currency: string) {
  if (!method) return quote.needsApproval ? 'Send request' : 'Book';
  if (method.method === 'CARD') return quote.needsApproval ? 'Send request' : `Go to payment, ${money(quote.price, currency)}`;
  const verb = quote.needsApproval ? 'Send request' : 'Book';
  if (method.method === 'BUNDLE') return `${verb} with bundle`;
  return method.method === 'PASS' ? `${verb} with membership` : `${verb} with credits`;
}
