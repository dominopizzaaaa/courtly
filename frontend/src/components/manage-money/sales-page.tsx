'use client';

import Link from 'next/link';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/money/form-dialog';
import { ShowMore } from '@/components/money/wallet-page';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Field, MoneyInput, Segmented } from '@/components/ui/form';
import { Badge, Card, EmptyState, LoadError, Loading, Notice, PageHeader } from '@/components/ui/surface';
import { apiPost, downloadFile, errorMessage, query } from '@/lib/api';
import type { ManageOrder, ManageOrders, OrderStatus, RefundOrderInput } from '@/lib/contract';
import { longDate, orderState } from '@/lib/money-text';
import { may } from '@/lib/session';
import { usePages } from '@/lib/use-pages';
import { credits, money } from '@/lib/utils';
import { useAddressValue } from './use-address-value';

const statuses = ['PAID', 'REFUNDED', 'PENDING', 'ALL'] as const;
const isDate = (text: string) => /^\d{4}-\d{2}-\d{2}$/u.test(text);

export function SalesPage() {
  const role = useClubRole();
  // The filters live in the address, so Back from a player or a reload keeps them.
  const [status, setStatus] = useAddressValue<OrderStatus | 'ALL'>('status', 'PAID', statuses);
  const [typed, setTyped] = useAddressValue('search', '');
  const [askedFrom, setFrom] = useAddressValue('from', '');
  const [askedTo, setTo] = useAddressValue('to', '');
  const from = isDate(askedFrom) ? askedFrom : '';
  const to = isDate(askedTo) ? askedTo : '';
  const search = useDeferredValue(typed.trim());
  const filter = query({ status: status === 'ALL' ? '' : status, search, from, to });
  const base = `/clubs/${role.slug}/manage`;
  const orders = usePages<ManageOrder, ManageOrders>(`${base}/orders${filter}`);
  const [refunding, setRefunding] = useState<ManageOrder | null>(null);
  const [downloading, setDownloading] = useState(false);
  async function download() {
    setDownloading(true);
    try {
      const { blob, filename } = await downloadFile(`${base}/orders.csv${filter}`, 'sales.csv');
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (cause) { toast.error(errorMessage(cause)); } finally { setDownloading(false); }
  }
  return <>
    <PageHeader title="Sales" description="Payments made online or recorded at the counter, including when players buy credits." actions={<Button variant="outline" busy={downloading} onClick={() => void download()}><Download size={18} aria-hidden />Download list</Button>} />
    <div className="mb-5 space-y-4">
      <Segmented label="Show" value={status} onChange={setStatus} options={[{ value: 'PAID', label: 'Paid' }, { value: 'REFUNDED', label: 'Refunded' }, { value: 'PENDING', label: 'Waiting' }, { value: 'ALL', label: 'All' }]} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-4 sm:grid-cols-[1fr_11rem_11rem]">
        <Field label="Search by player, item or receipt number" className="col-span-full sm:col-span-1"><input type="search" enterKeyHint="search" autoComplete="off" value={typed} onChange={event => setTyped(event.target.value)} /></Field>
        <Field label="From"><input type="date" max={to || undefined} value={from} onChange={event => setFrom(event.target.value)} /></Field>
        <Field label="To"><input type="date" min={from || undefined} value={to} onChange={event => setTo(event.target.value)} /></Field>
      </div>
    </div>
    {orders.error && !orders.items ? <LoadError message={orders.error} retry={orders.reload} /> : !orders.items ? <Loading />
      : !orders.items.length ? <EmptyState title="Nothing to show">{search || from || to || status !== 'PAID' ? 'Try other dates or another search.' : 'Sales appear here once a player pays online or you record one at the counter.'}</EmptyState>
        : <>{status !== 'PENDING' && orders.first && <p className="mb-3" aria-live="polite"><strong className="text-lg tabular-nums">{money(orders.first.taken)}</strong> <span className="text-muted">taken, less refunds{from || to ? ' for these dates' : ''}</span></p>}<Card className="py-1"><ul className="divide-y divide-line">{orders.items.map(order => <Row key={order.id} order={order} playerHref={order.playerUserId && may(role, 'PLAYERS') ? `/manage/${role.slug}/players/${order.playerUserId}` : null} onRefund={() => setRefunding(order)} />)}</ul></Card></>}
    {orders.items && <ShowMore list={orders} />}
    <RefundDialog order={refunding} onClose={() => setRefunding(null)} onSubmit={async input => {
      const refunded = await apiPost<ManageOrder>(`${base}/orders/${refunding!.id}/refund`, input);
      toast.success(refunded.refundPending ? 'The refund is on its way. Stripe has not confirmed it yet.' : 'Refund recorded');
      void orders.reload();
    }} />
  </>;
}

function Row({ order, playerHref, onRefund }: { order: ManageOrder; playerHref: string | null; onRefund: () => void }) {
  const state = orderState(order);
  return <li className="grid gap-x-4 gap-y-2 py-4 sm:grid-cols-[1.5fr_1fr_auto] sm:items-center">
    <div className="min-w-0"><p className="font-semibold">{order.description}</p><p className="text-sm">{playerHref ? <Link href={playerHref} className="tap-around underline underline-offset-4">{order.playerName}</Link> : order.playerName}</p></div>
    <div className="text-sm text-muted"><p>{longDate(order.paidAt ?? order.createdAt)}, {order.method === 'CARD' ? 'online' : `at the counter${order.recordedBy ? `, by ${order.recordedBy}` : ''}`}</p>{order.note && <p className="wrap-anywhere">{order.note}</p>}</div>
    <div className="flex flex-wrap items-center gap-3 sm:justify-end">
      <div className="text-right"><p className="font-semibold">{money(order.amount, order.currency)}</p>{order.refundedAmount > 0 && order.status !== 'REFUNDED' && <p className="text-sm text-muted">{money(order.refundedAmount, order.currency)} refunded</p>}</div>
      <Badge tone={state.tone}>{state.label}</Badge>
      {order.status === 'PAID' && !order.refundPending && <Button variant="outline" size="sm" onClick={onRefund} aria-label={`${order.amount ? 'Refund' : 'Take back'} ${order.description} for ${order.playerName}`}>{order.amount ? 'Refund' : 'Take back'}</Button>}
    </div>
  </li>;
}

function RefundDialog({ order, onClose, onSubmit }: { order: ManageOrder | null; onClose: () => void; onSubmit: (input: RefundOrderInput) => Promise<void> }) {
  const left = order ? order.amount - order.refundedAmount : 0;
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const attempt = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => { if (order) { setAmount(order.amount - order.refundedAmount); setReason(''); attempt.current = null; } }, [order]);
  const free = order?.amount === 0;
  const tooMuch = amount !== null && amount > left;
  return <FormDialog open={order !== null} onClose={onClose} danger title={free ? 'Take this back' : 'Refund'} submitLabel={free ? 'Take back' : `Refund ${money(amount ?? 0, order?.currency)}`} disabled={!reason.trim() || tooMuch || (!free && !amount)}
    description={order && <>{order.description} for {order.playerName}{!free && <>. {money(order.amount, order.currency)} was paid {order.method === 'CARD' ? 'online' : 'at the counter'}.</>}</>}
    onSubmit={() => {
      const input = { amount: amount ?? 0, reason: reason.trim() };
      const body = JSON.stringify(input);
      if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
      return onSubmit({ ...input, idempotencyKey: attempt.current.key });
    }}>
    {!free && <Field label="How much" hint={`Up to ${money(left, order?.currency)}.`} error={tooMuch ? 'That is more than is left.' : null}><MoneyInput required value={amount} onChange={setAmount} /></Field>}
    <Field label="Reason" hint="Kept in your records."><input required maxLength={300} value={reason} onChange={event => setReason(event.target.value)} /></Field>
    {order && <Notice tone="warning"><ul className="list-disc space-y-1 pl-4">
      {!free && <li>{order.method === 'CARD' ? 'The money goes back to how they paid, from your Stripe account.' : 'Give the money back yourself. This only records it.'}</li>}
      {order.unusedCredits !== null && <li>{order.unusedCredits ? <>The {credits(order.unusedCredits)} they haven’t used are taken back, even if you refund only part.</> : 'They have used all the credits, so there are none to take back.'}</li>}
      {order.kind === 'PASS' && <li>Their membership ends now. Bookings they already made with it stay.</li>}
      {order.kind === 'PLACE' && order.place?.status !== 'CANCELLED' && <li>The booking itself stays. Cancel it in the calendar if they aren’t coming.</li>}
    </ul></Notice>}
  </FormDialog>;
}
