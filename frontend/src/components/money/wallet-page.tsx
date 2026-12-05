'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Balance, HistoryList, LotList, PassList } from './credit-lots';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import type { CreditHistoryItem, OrderDetail, Wallet } from '@/lib/contract';
import { longDate, orderState } from '@/lib/money-text';
import { useApi } from '@/lib/use-api';
import { usePages } from '@/lib/use-pages';
import { money } from '@/lib/utils';

export function WalletPage() {
  const wallets = useApi<Wallet[]>('/me/wallets');
  return <>
    <PageHeader title="Credits and memberships" description="Credits work only at the club where you got them. One credit pays for S$1 of its prices." />
    {wallets.error && !wallets.data ? <LoadError message={wallets.error} retry={wallets.reload} /> : !wallets.data ? <Loading />
      : !wallets.data.length ? <EmptyState title="No credits yet" action={<Button asChild><Link href="/clubs">See clubs</Link></Button>}>Buy a package at a club and its credits appear here.</EmptyState>
        : <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">{wallets.data.map(wallet => <WalletCard key={wallet.club.slug} wallet={wallet} />)}</div>}
    <Purchases />
  </>;
}

function WalletCard({ wallet }: { wallet: Wallet }) {
  const { club } = wallet;
  const [open, setOpen] = useState(false);
  return <Card>
    <section aria-labelledby={`wallet-${club.slug}`}>
      <h2 id={`wallet-${club.slug}`} className="mb-3 flex items-center gap-3 font-semibold">{club.logoUrl && <img src={club.logoUrl} alt="" className="h-9 w-9 rounded-lg object-cover" />}{club.name}</h2>
      <Balance wallet={wallet} />
      {wallet.lots.length > 0 && <div className="mt-4 border-t border-line"><LotList lots={wallet.lots} /></div>}
      {wallet.passes.length > 0 && <><h3 className="mt-5 font-semibold">Memberships</h3><PassList passes={wallet.passes} /></>}
      <div className="mt-4 flex flex-wrap gap-2">
        {club.live ? <><Button asChild><Link href={`/c/${club.slug}/pricing`}>Buy more<span className="sr-only"> at {club.name}</span></Link></Button>
          <Button asChild variant="outline"><Link href={`/c/${club.slug}`}>Book<span className="sr-only"> at {club.name}</span></Link></Button></>
          : <p className="w-full text-sm text-muted">This club isn’t taking bookings on Courtly at the moment. What you have here is kept, with the same end dates.</p>}
        <Button variant="ghost" aria-expanded={open} aria-controls={`history-${club.slug}`} onClick={() => setOpen(!open)}>{open ? 'Hide history' : 'History'}<span className="sr-only"> at {club.name}</span></Button>
      </div>
      <div id={`history-${club.slug}`} hidden={!open} className="mt-4 border-t border-line pt-2">{open && <History slug={club.slug} />}</div>
    </section>
  </Card>;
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
        <span className="min-w-0"><span className="block font-semibold">{order.description}</span><span className="block text-sm text-muted">{order.club.name}, {longDate(order.paidAt ?? order.createdAt)}</span></span>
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
