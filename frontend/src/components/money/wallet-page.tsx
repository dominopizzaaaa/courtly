'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { Balance, HistoryList, PassList } from './credit-lots';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { apiPost, errorMessage } from '@/lib/api';
import type { PassSummary } from '@/lib/contract';
import { Badge, Card, EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import type { CreditHistoryItem, OrderDetail, Wallet } from '@/lib/contract';
import { longDate, orderState, purchaseName } from '@/lib/money-text';
import { useApi } from '@/lib/use-api';
import { usePages } from '@/lib/use-pages';
import { cn, credits, duration, money } from '@/lib/utils';

export function WalletPage() {
  const wallets = useApi<Wallet[]>('/me/wallets');
  return <>
    <PageHeader title="Wallet" description="One credit pays for S$1 of any booking at the club where you got it." />
    {wallets.error && !wallets.data ? <LoadError message={wallets.error} retry={wallets.reload} /> : !wallets.data ? <Loading />
      : !wallets.data.length ? <EmptyState title="No credits yet" action={<Button asChild><Link href="/clubs">See clubs</Link></Button>}>Buy credits from a club and they’ll appear here.</EmptyState>
        : <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">{wallets.data.map(wallet => <WalletCard key={wallet.club.slug} wallet={wallet} onChanged={wallets.reload} />)}</div>}
    <Purchases />
  </>;
}

function WalletCard({ wallet, onChanged }: { wallet: Wallet; onChanged: () => Promise<void> }) {
  const { club } = wallet;
  const [open, setOpen] = useState(false);
  const bundles = wallet.coachingBundles?.filter(bundle => (bundle.remainingMinutes ?? bundle.remaining) > 0) ?? [];
  return <Card>
    <section aria-labelledby={`wallet-${club.slug}`}>
      <h2 id={`wallet-${club.slug}`} className="mb-3 flex items-center gap-3 font-semibold">{club.logoUrl && <img src={club.logoUrl} alt="" className="h-9 w-9 rounded-lg object-cover" />}{club.name}</h2>
      <Balance wallet={wallet} />
      <CreditExpiry lots={wallet.lots} />
      {wallet.passes.length > 0 && <><h3 className="mt-5 font-semibold">Memberships</h3><PassList passes={wallet.passes} action={pass => pass.startToday ? <StartToday slug={club.slug} pass={pass} startToday={pass.startToday} onStarted={onChanged} /> : null} /></>}
      {bundles.length > 0 && <>
        <h3 className="mt-5 font-semibold">Coaching bundles</h3>
        <ul className="divide-y divide-line">
          {bundles.map(bundle => <li key={bundle.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm">
            <div className="min-w-0">
              <p className="font-semibold wrap-anywhere">{bundle.coachingTypeName}</p>
              <p className="text-muted wrap-anywhere">{bundle.tierName} · {bundle.remainingMinutes === undefined
                ? `${bundle.remaining} ${bundle.remaining === 1 ? 'session' : 'sessions'}`
                : duration(bundle.remainingMinutes)} left</p>
            </div>
          </li>)}
        </ul>
        {club.live && <Button asChild size="sm" variant="outline" className="mt-1"><Link href={`/c/${club.slug}/coaching`}>Book coaching</Link></Button>}
      </>}
      <div className="mt-4 flex flex-wrap gap-2">
        {club.live ? <><Button asChild><Link href={`/c/${club.slug}/pricing`}>Buy credits<span className="sr-only"> at {club.name}</span></Link></Button>
          <Button asChild variant="outline"><Link href={`/c/${club.slug}`}>Book<span className="sr-only"> at {club.name}</span></Link></Button></>
          : <p className="w-full text-sm text-muted">This club isn’t taking bookings on Courtly at the moment. What you have here is kept, with the same end dates.</p>}
        <Button variant="ghost" aria-expanded={open} aria-controls={`history-${club.slug}`} onClick={() => setOpen(!open)}>{open ? 'Hide history' : 'History'}<span className="sr-only"> at {club.name}</span></Button>
      </div>
      <div id={`history-${club.slug}`} hidden={!open} className="mt-4 border-t border-line pt-2">{open && <History slug={club.slug} />}</div>
    </section>
  </Card>;
}

function CreditExpiry({ lots }: { lots: Wallet['lots'] }) {
  const expiring = new Map<string, number>();
  for (const lot of lots) {
    if (!lot.expiresAt) continue;
    const date = longDate(lot.expiresAt);
    expiring.set(date, (expiring.get(date) ?? 0) + lot.remaining);
  }
  if (!expiring.size) return null;
  return <ul className="mt-2 space-y-1 text-sm text-muted">
    {[...expiring].map(([date, amount]) => <li key={date}>Use {credits(amount)} by {date}.</li>)}
  </ul>;
}

/** A membership bought ahead waits for the one before it. When that one is gone,
 * its holder may start this one today; it keeps its length. Leaving it is fine too.
 * With more of the same waiting behind it, they also choose whether those follow. */
function StartToday({ slug, pass, startToday, onStarted }: { slug: string; pass: PassSummary; startToday: NonNullable<PassSummary['startToday']>; onStarted: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Nothing behind it moves unless its holder picks that.
  const [bringLater, setBringLater] = useState(false);
  const group = useId();
  const { endsAt, later } = startToday;
  const next = later && later.count > 1 ? 'next ones' : 'next one';
  async function start() {
    setBusy(true); setError(null);
    try { await apiPost<Wallet>(`/clubs/${slug}/passes/${encodeURIComponent(pass.id)}/start`, later ? { bringLater } : {}); await onStarted(); setOpen(false); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  const choice = (picked: boolean, label: string, detail: string) => <label className={cn('flex items-start gap-3 rounded-2xl border p-4 font-normal transition-colors', bringLater === picked ? 'border-brand bg-brand-soft' : 'border-line bg-surface hover:bg-sunken')}>
    <input type="radio" name={group} className="mt-0.5" checked={bringLater === picked} disabled={busy} onChange={() => setBringLater(picked)} />
    <span className="min-w-0 flex-1"><span className="block font-semibold">{label}</span><span className="block text-muted">{detail}</span></span>
  </label>;
  return <>
    <Button variant="outline" size="sm" onClick={() => { setBringLater(false); setOpen(true); }}>Start it today<span className="sr-only">: {pass.name}</span></Button>
    <Dialog open={open} onOpenChange={next => { if (!busy) { setError(null); setOpen(next); } }}><DialogContent>
      <DialogTitle className="text-xl font-semibold tracking-tight">Start {pass.name} today?</DialogTitle>
      <DialogDescription className="mt-2 text-muted">It would start today and end on {longDate(endsAt)}, instead of running from {longDate(pass.startsAt)} to {longDate(pass.endsAt)}. It lasts just as long, and this can’t be undone. If you leave it, nothing changes.</DialogDescription>
      {later && <fieldset className="mt-5"><legend className="font-semibold">You have {later.count === 1 ? 'one more' : `${later.count} more`} of this membership after it</legend>
        <div className="mt-3 grid grid-cols-1 gap-2">
          {choice(false, 'Start only this one today', `Your next one still starts on ${longDate(later.nextStartsAt)}, so you have no membership from ${longDate(endsAt)} until then.`)}
          {choice(true, `Start this one today and bring my ${next} forward too`, `${later.count === 1 ? 'It then follows' : 'They then follow'} straight on, each just as long, and you are covered without a gap until ${longDate(later.broughtEndsAt)}.`)}
        </div>
      </fieldset>}
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      <div className="mt-6 flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Leave it</Button><Button busy={busy} onClick={() => void start()}>Start it today</Button></div>
    </DialogContent></Dialog>
  </>;
}

function History({ slug }: { slug: string }) {
  const history = usePages<CreditHistoryItem>(`/clubs/${slug}/wallet/history`);
  if (history.error && !history.items) return <LoadError message={history.error} retry={history.reload} />;
  if (!history.items) return <Loading />;
  if (!history.items.length) return <p className="py-3 text-sm text-muted">Nothing yet. Credits you get and spend show here.</p>;
  return <><HistoryList items={history.items} /><ShowMore list={history} /></>;
}

function Purchases() {
  const orders = usePages<OrderDetail>('/me/orders');
  if (orders.items && !orders.items.length) return null;
  return <section className="mt-12" aria-labelledby="purchases"><h2 id="purchases" className="mb-3 text-xl font-semibold tracking-tight">Payments and receipts</h2>
    {orders.error && !orders.items ? <LoadError message={orders.error} retry={orders.reload} /> : !orders.items ? <Loading /> : <><Card className="py-1"><ul className="divide-y divide-line">
      {orders.items.map(order => { const state = orderState(order); return <li key={order.id}><Link href={`/orders/${order.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3.5 hover:underline">
        <span className="min-w-0"><span className="block font-semibold">{purchaseName(order)}</span><span className="block text-sm text-muted">{order.club.name}, {longDate(order.paidAt ?? order.createdAt)}</span></span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-semibold">{money(order.amount, order.currency)}</span><Badge tone={state.tone}>{state.label}</Badge></span>
      </Link></li>; })}
    </ul></Card><ShowMore list={orders} /></>}
  </section>;
}

/** The rest of a list that comes in pages. */
export const ShowMore = ({ list }: { list: Pick<ReturnType<typeof usePages>, 'hasMore' | 'loadMore' | 'loadingMore' | 'moreError'> }) => <>
  {list.moreError && <p role="alert" className="mt-3 text-sm text-danger">{list.moreError}</p>}
  {list.hasMore && <Button variant="outline" className="mt-4" busy={list.loadingMore} onClick={() => void list.loadMore()}>Show more</Button>}
</>;
