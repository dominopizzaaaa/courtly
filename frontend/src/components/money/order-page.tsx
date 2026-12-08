'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Missing, orMissing } from '@/components/booking/missing';
import { Button } from '@/components/ui/button';
import { CheckRow } from '@/components/ui/form';
import { Badge, Card, LoadError, Loading, Notice, PageHeader } from '@/components/ui/surface';
import { apiPost, errorCode, errorMessage } from '@/lib/api';
import type { CheckoutReview, CheckoutSession, OrderDetail } from '@/lib/contract';
import { safeLocalReturnPath } from '@/lib/account-security';
import { bookAgainHref, cameBackText } from '@/lib/booking/words';
import { longDate, orderState, purchaseName } from '@/lib/money-text';
import { POLICY_PATHS } from '@/lib/policies';
import { useApi } from '@/lib/use-api';
import { useNow } from '@/lib/use-now';
import { money, shortDate, time } from '@/lib/utils';

const PaymentForm = dynamic(() => import('./payment-form'), { ssr: false, loading: () => <Loading label="Opening the payment form…" /> });

/** One order: check it, accept it, pay it, and see how it went. The server
 * decides every state, so reloading at any point carries on from there. */
export function OrderPage({ orderId }: { orderId: string }) {
  const search = useSearchParams();
  const router = useRouter();
  const next = safeLocalReturnPath(search.get('next'));
  // A bank's own page sends people back with its verdict in the address.
  const returned = search.get('redirect_status');
  const [waiting, setWaiting] = useState(returned !== null && returned !== 'failed');
  const order = useApi<OrderDetail | null>(`/me/orders/${orderId}`, { load: orMissing });
  const { setData } = order;
  useEffect(() => {
    if (returned !== null) router.replace(`/orders/${orderId}${next ? `?${new URLSearchParams({ next })}` : ''}`);
  }, [returned, router, orderId, next]);

  if (order.error && !order.data) return <LoadError message={order.error} retry={order.reload} />;
  if (order.loading) return <Loading />;
  if (!order.data) return <Missing what="payment" />;
  const detail = order.data;
  if (detail.status === 'CANCELLED' && detail.saleChange) return <><PageHeader title={detail.description} description={detail.club.name} /><SaleChanged order={detail} /></>;
  if (detail.status !== 'PENDING') return <Settled order={detail} next={next} />;
  if (waiting) return <Waiting orderId={orderId} onChange={setData} onGiveUp={() => setWaiting(false)} />;
  return <Pay order={detail} failed={returned === 'failed'} reload={order.reload} onChange={setData} onPaid={() => setWaiting(true)} />;
}

function Pay({ order, failed, reload, onChange, onPaid }: {
  order: OrderDetail; failed: boolean; reload: () => Promise<void>; onChange: (order: OrderDetail) => void; onPaid: () => void;
}) {
  const review = useApi<CheckoutReview>(`/me/orders/${order.id}/checkout`);
  const [accepted, setAccepted] = useState(false);
  const [session, setSession] = useState<CheckoutSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(failed ? 'Your bank did not approve the payment, so you haven’t been charged. You can try again.' : null);
  const key = useRef<string | null>(null);
  const now = useNow(1000);
  const left = order.payBefore && now !== null ? Date.parse(order.payBefore) - now : null;
  const over = left !== null && left <= 0;
  // A payment may have finished in the last second, so ask Stripe, not only us.
  useEffect(() => { if (over) void apiPost<OrderDetail>(`/me/orders/${order.id}/checkout/refresh`).then(onChange, () => undefined); }, [over, order.id, onChange]);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!review.data) return;
    setBusy(true); setProblem(null);
    const { reviewHash, termsVersion, cancellation, packageTermsVersion } = review.data;
    try {
      key.current ??= crypto.randomUUID();
      const opened = await apiPost<CheckoutSession>(`/me/orders/${order.id}/checkout`, {
        acceptance: { accepted: true, reviewHash, termsVersion, cancellationPolicyVersion: cancellation.version, packageTermsVersion }, idempotencyKey: key.current,
      });
      if (opened.status === 'SUCCEEDED' || !opened.clientSecret) await reload();
      else setSession(opened);
    } catch (cause) {
      if (errorCode(cause) === 'PAYMENT_PROCESSING') { onPaid(); return; }
      if (errorCode(cause) === 'CHECKOUT_REVIEW_CHANGED') { setAccepted(false); await review.reload(); }
      // The club changed the price or stopped selling it: the order now says so.
      if (errorCode(cause) === 'PRICE_CHANGED' || errorCode(cause) === 'NO_LONGER_ON_SALE') { await reload(); return; }
      setProblem(errorMessage(cause));
    } finally { setBusy(false); }
  }

  const back = order.club.live ? <Link href={`/c/${order.club.slug}`} className="tap font-semibold underline underline-offset-4">Back to {order.club.name}</Link> : order.club.name;
  if (order.saleChange) return <><PageHeader title={purchaseName(order)} description={back} /><SaleChanged order={order} /></>;
  if (over || review.error) return <>
    <PageHeader title={purchaseName(order)} description={back} />
    <Notice tone="warning" title={over ? 'The time to pay ran out' : 'This can’t be paid here right now'}>{over
      ? <><p>This place was released. If you had already paid, you get the place or all of your money back.</p>{order.place && order.club.live && <Button asChild className="mt-4"><Link href={bookAgainHref(order.club.slug, order.place.kind)}>Book again</Link></Button>}</> : review.error}</Notice>
  </>;
  /** Another tab may have paid this, and then the form here can only fail. */
  async function settledElsewhere() {
    try {
      const latest = await apiPost<OrderDetail>(`/me/orders/${order.id}/checkout/refresh`);
      if (latest.status !== 'PENDING') onChange(latest);
      return latest.status !== 'PENDING';
    } catch { return false; }
  }
  if (!review.data) return <Loading />;
  const { merchant, item, cancellation } = review.data;
  return <>
    <PageHeader title={session ? 'Pay' : 'Check and pay'} description={back} />
    {order.payBefore && <div className="mb-5 rounded-xl bg-warning-soft p-4 text-sm text-warning"><span className="font-semibold">Pay by {shortDate(order.payBefore)}, {time(order.payBefore)}</span> to keep this place.{left !== null && left < 3_600_000 && <span role="timer" className="tabular-nums"> {Math.floor(left / 60_000)}:{String(Math.floor(left / 1000) % 60).padStart(2, '0')} left.</span>}</div>}
    {problem && <Notice tone="danger" className="mb-5">{problem}</Notice>}
    <div className="grid items-start gap-5 *:min-w-0 lg:grid-cols-[1.1fr_1fr]">
      <Card>
        <div className="flex items-start justify-between gap-4"><h2 className="min-w-0 text-lg font-semibold wrap-anywhere">{item.name}</h2><p className="shrink-0 text-lg font-semibold">{money(order.amount, order.currency)}</p></div>
        <ul className="mt-3 space-y-1 text-sm">{item.details.map(line => <li key={line}>{line}</li>)}</ul>
        <h3 className="mt-6 font-semibold">If you change your mind</h3>
        <p className="mt-1 text-sm">{cancellation.summary}</p>
        <h3 className="mt-6 font-semibold">Who you are paying</h3>
        <p className="mt-1 text-sm">{merchant.name} ({merchant.legalName}{merchant.registrationNumber && `, ${merchant.registrationNumber}`})<br />{merchant.supportAddress}<br /><a href={`mailto:${merchant.supportEmail}`} className="underline underline-offset-4">{merchant.supportEmail}</a></p>
        <p className="mt-2 text-sm text-muted">{merchant.gstRegistrationNumber ? `The price includes GST. GST number ${merchant.gstRegistrationNumber}.` : 'The club says it is not registered for GST.'} The club sells this and handles refunds. Courtly only provides the booking site.</p>
      </Card>
      <Card>{session
        ? <><h2 className="mb-4 text-lg font-semibold">How would you like to pay?</h2><PaymentForm session={session} amount={order.amount} currency={order.currency} onPaid={onPaid} onFailed={settledElsewhere} />
          <Button variant="ghost" className="mt-2 w-full" onClick={() => setSession(null)}>Go back</Button></>
        : <form onSubmit={event => void start(event)}>
          <h2 className="mb-4 text-lg font-semibold">Total {money(order.amount, order.currency)}</h2>
          <CheckRow required checked={accepted} onChange={event => setAccepted(event.target.checked)} label={<>I’ve checked this and I agree to the <PolicyLink href={POLICY_PATHS.terms}>Terms</PolicyLink>, <PolicyLink href={POLICY_PATHS.cancellationRefunds}>Cancellation and Refund Policy</PolicyLink>{review.data.packageTermsVersion && <> and <PolicyLink href={POLICY_PATHS.packageTerms}>Package Terms</PolicyLink></>}</>} />
          <Button type="submit" size="lg" className="mt-5 w-full" busy={busy} disabled={!accepted}>Continue to payment</Button>
          <p className="mt-3 text-center text-sm text-muted">Pay by card or PayNow on the next step.</p>
        </form>}</Card>
    </div>
  </>;
}
/** An open purchase never keeps an old price. Say so, and offer today's. */
function SaleChanged({ order }: { order: OrderDetail }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offSale = order.saleChange === 'NO_LONGER_ON_SALE';
  async function again() {
    setBusy(true); setError(null);
    try { router.push(`/orders/${(await apiPost<OrderDetail>(`/clubs/${order.club.slug}/orders`, { item: order.item })).id}`); }
    catch (cause) { setError(errorMessage(cause)); setBusy(false); }
  }
  return <Notice tone="warning" title={offSale ? 'This is no longer on sale' : 'The price changed'}>
    <p>{offSale ? 'The club stopped selling this, so it can’t be paid for. You haven’t been charged.' : 'The club changed this after you opened it, so it can’t be paid at the old price. You haven’t been charged. Refresh to see the new price.'} If a payment still arrives for this one, all of it is returned automatically.</p>
    {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
    {order.club.live && <div className="mt-4 flex flex-wrap gap-2">
      {!offSale && order.item && <Button busy={busy} onClick={() => void again()}>See the new price</Button>}
      <Button asChild variant={offSale ? 'default' : 'outline'}><Link href={`/c/${order.club.slug}/pricing`}>See what the club sells</Link></Button>
    </div>}
  </Notice>;
}

const PolicyLink = ({ href, children }: { href: string; children: string }) => <Link href={href} target="_blank" className="underline underline-offset-4">{children}<span className="sr-only"> (opens in a new tab)</span></Link>;

const CHECK_EVERY_MS = 2500;
const SLOW_AFTER_MS = 45_000;
/** Paid at Stripe, not yet confirmed here. Asks until the order settles. */
function Waiting({ orderId, onChange, onGiveUp }: { orderId: string; onChange: (order: OrderDetail) => void; onGiveUp: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const check = async () => {
      try {
        const order = await apiPost<OrderDetail>(`/me/orders/${orderId}/checkout/refresh`);
        if (stopped) return;
        if (order.status !== 'PENDING') { onChange(order); return; }
      } catch { /* A missed answer is not a failed payment; ask again. */ }
      if (stopped) return;
      const late = Date.now() - started > SLOW_AFTER_MS;
      setSlow(late);
      timer = setTimeout(() => void check(), late ? CHECK_EVERY_MS * 4 : CHECK_EVERY_MS);
    };
    void check();
    return () => { stopped = true; clearTimeout(timer); };
  }, [orderId, onChange]);
  return <><PageHeader title="Confirming your payment" />
    <Loading label="Waiting for Stripe to confirm…" />
    {slow && <Notice tone="warning" title="This is taking longer than usual" className="mt-4">
      You can close this page. Your receipt comes by email once the payment is confirmed, and if it can’t be used you get all of it back. Please don’t pay a second time.
      <div className="mt-3"><Button variant="outline" size="sm" onClick={onGiveUp}>I didn’t finish paying</Button></div>
    </Notice>}
  </>;
}

/** Paid, refunded or closed. Also where people come back to see a purchase. */
function Settled({ order, next }: { order: OrderDetail; next: string | null }) {
  const state = orderState(order);
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const { place } = order;
  const returning = order.status === 'REFUNDED' || (order.refundPending > 0 && order.refundPending + order.refundedAmount >= order.amount);
  const cancelled = place?.status === 'CANCELLED';
  // The price row and the refund rows say what happened to the money itself.
  const cameBack = cancelled && !returning && place.cancelledBy !== 'SYSTEM' ? cameBackText({ ...place, method: order.method, price: order.amount, moneyReturned: order.refundedAmount + order.refundPending, passDailyLimit: null }, order.currency) : null;
  const title = order.status === 'CANCELLED' ? 'This purchase was closed'
    : returning ? order.method === 'CARD' ? 'Your money is coming back' : 'This was refunded'
      : cancelled ? 'This booking was cancelled' : order.kind === 'PLACE' ? 'You’re booked' : 'Thank you, it’s yours';
  return <div ref={heading} tabIndex={-1} className="outline-none">
    <PageHeader title={title}
      description={order.club.live ? <Link href={`/c/${order.club.slug}`} className="tap font-semibold underline underline-offset-4">{order.club.name}</Link> : order.club.name} />
    <Card className="max-w-xl">
      <div className="flex items-start justify-between gap-4"><h2 className="min-w-0 text-lg font-semibold wrap-anywhere">{purchaseName(order)}</h2><span className="shrink-0"><Badge tone={state.tone}>{state.label}</Badge></span></div>
      <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm">
        <dt className="text-muted">Price</dt><dd>{money(order.amount, order.currency)}</dd>
        {order.paidAt && <><dt className="text-muted">Paid</dt><dd>{longDate(order.paidAt)}, {order.method === 'CARD' ? 'online' : 'at the counter'}</dd></>}
        {order.refundedAmount > 0 && <><dt className="text-muted">Refunded</dt><dd>{money(order.refundedAmount, order.currency)}</dd></>}
        {order.refundPending > 0 && <><dt className="text-muted">On its way back</dt><dd>{money(order.refundPending, order.currency)}</dd></>}
      </dl>
      {order.status === 'CANCELLED' && <p className="mt-4 text-sm">{order.kind === 'PLACE' ? 'The place was released before it was paid.' : 'It wasn’t paid in time, or you started again.'} If a payment still arrives, all of it is returned automatically.</p>}
      {cameBack && <p className="mt-4 text-sm">{cameBack}</p>}
      {returning && cancelled && place.cancelledBy === 'SYSTEM' && <p className="mt-4 text-sm">Your payment came after the time to pay had ended and the place was released, so it couldn’t be used.</p>}
      {returning && place && !cancelled && <p className="mt-4 text-sm">You still have this booking. Cancel it if you don’t need it.</p>}
      {returning && order.method === 'CARD' && <p className="mt-4 text-sm">It goes back to how you paid. Banks can take up to 10 days to show it.</p>}
      <div className="mt-6 flex flex-wrap gap-2">
        {next && order.status === 'PAID' && <Button asChild><Link href={next}>Continue booking</Link></Button>}
        {order.status !== 'CANCELLED' && (order.placeId
          ? <Button asChild variant={cancelled ? 'outline' : 'default'}><Link href={`/bookings/${order.placeId}`}>See your booking</Link></Button>
          : order.status === 'PAID' && <Button asChild variant={next ? 'outline' : 'default'}><Link href="/wallet">See your credits</Link></Button>)}
        {place && order.club.live && (order.status === 'CANCELLED' || cancelled) && <Button asChild><Link href={bookAgainHref(order.club.slug, place.kind)}>Book again</Link></Button>}
        {!place && order.club.live && order.status === 'CANCELLED' && <Button asChild><Link href={`/c/${order.club.slug}/pricing`}>See prices</Link></Button>}
        {order.receiptId && <Button asChild variant="outline"><Link href={`/orders/${order.id}/receipt`}>Receipt</Link></Button>}
      </div>
    </Card>
  </div>;
}
