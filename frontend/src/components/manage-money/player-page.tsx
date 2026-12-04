'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CreditsDialog, ExpiryDialog, SaleDialog } from './player-dialogs';
import { Balance, HistoryList, LotList, PassList } from '@/components/money/credit-lots';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Badge, Card, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import { apiPatch, errorMessage } from '@/lib/api';
import type { PlayerDetail, Wallet } from '@/lib/contract';
import { longDate, orderState } from '@/lib/money-text';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { dateKey, money, shortDate, timeRange } from '@/lib/utils';

export function PlayerPage({ userId }: { userId: string }) {
  const role = useClubRole(); const { slug } = role;
  const player = useApi<PlayerDetail>(`/clubs/${slug}/manage/players/${userId}`);
  const [dialog, setDialog] = useState<'SALE' | 'CREDITS' | null>(null);
  const [lot, setLot] = useState<Wallet['lots'][number] | null>(null);
  if (player.error && !player.data) return <LoadError message={player.error} retry={player.reload} />;
  if (!player.data) return <Loading />;
  const { data } = player;
  const changed = (next: PlayerDetail) => { player.setData(next); toast.success('Saved'); };
  const close = () => setDialog(null);
  return <>
    <PageHeader title={data.name} description={<><a href={`mailto:${data.email}`} className="break-all underline underline-offset-4">{data.email}</a>{data.phone && <><br /><a href={`tel:${data.phone.replace(/\s/gu, '')}`} className="underline underline-offset-4">{data.phone}</a></>}</>}
      actions={<><Button onClick={() => setDialog('SALE')}>Sell a package or membership</Button><Button variant="outline" onClick={() => setDialog('CREDITS')}>Add or take credits</Button></>} />
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <div className="space-y-5">
        <Card><h2 className="mb-2 font-semibold">Credits</h2><Balance wallet={data.wallet} />
          {data.wallet.lots.length > 0 && <div className="mt-3 border-t border-line"><LotList lots={data.wallet.lots} action={row => <Button variant="outline" size="sm" onClick={() => setLot(row)} aria-label={`Change the end date of ${row.label}`}>Change end date</Button>} /></div>}
          {data.wallet.passes.length > 0 && <><h3 className="mt-5 font-semibold">Memberships</h3><PassList passes={data.wallet.passes} /></>}</Card>
        <Notes key={data.userId} player={data} slug={slug} onSaved={player.setData} />
      </div>
      <div className="space-y-5">
        <Card><h2 className="font-semibold">Coming up</h2>{data.upcoming.length ? <ul className="divide-y divide-line">{data.upcoming.map(booking => <li key={booking.id} className="py-3 text-sm">
          <p className="font-semibold">{may(role, 'BOOKINGS') ? <Link href={`/manage/${slug}/calendar?date=${dateKey(booking.startAt)}&outlet=${booking.outletId}&booking=${booking.id}`} className="underline underline-offset-4">{booking.title}</Link> : booking.title}{booking.places[0]?.guestName && ` for ${booking.places[0].guestName}`}</p>
          <p className="text-muted">{shortDate(booking.startAt)}, {timeRange(booking.startAt, booking.endAt, 'Asia/Singapore')}{booking.tables.length > 0 && `, table ${booking.tables.map(table => table.number).join(', ')}`}</p></li>)}</ul> : <p className="mt-2 text-sm text-muted">No bookings ahead.</p>}</Card>
        <Card><h2 className="font-semibold">Purchases</h2>{data.orders.length ? <ul className="divide-y divide-line">{data.orders.map(order => { const state = orderState(order); return <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <span><span className="block font-semibold">{order.description}</span><span className="block text-muted">{longDate(order.paidAt ?? order.createdAt)}, {order.method === 'CARD' ? 'online' : 'at the counter'}</span></span>
          <span className="flex items-center gap-2"><span className="font-semibold">{money(order.amount, order.currency)}</span><Badge tone={state.tone}>{state.label}</Badge></span></li>; })}</ul> : <p className="mt-2 text-sm text-muted">Nothing bought yet.</p>}</Card>
        <Card><h2 className="font-semibold">Credit history</h2>{data.history.length ? <HistoryList items={data.history} /> : <p className="mt-2 text-sm text-muted">No credits yet.</p>}</Card>
      </div>
    </div>
    <p className="mt-8 text-sm"><Link href={`/manage/${slug}/players`} className="font-semibold underline underline-offset-4">All players</Link></p>
    <SaleDialog slug={slug} player={data} open={dialog === 'SALE'} onClose={close} onChange={changed} />
    <CreditsDialog slug={slug} player={data} open={dialog === 'CREDITS'} onClose={close} onChange={changed} />
    <ExpiryDialog slug={slug} lot={lot} onClose={() => setLot(null)} onChange={changed} />
  </>;
}

function Notes({ player, slug, onSaved }: { player: PlayerDetail; slug: string; onSaved: (player: PlayerDetail) => void }) {
  const [text, setText] = useState(player.notes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unsaved = text.trim() !== player.notes;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
  return <Card><form onSubmit={async event => {
    event.preventDefault(); setBusy(true); setError(null);
    try { onSaved(await apiPatch<PlayerDetail>(`/clubs/${slug}/manage/players/${player.userId}`, { notes: text.trim() })); toast.success('Notes saved'); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }}>
    <Field label="Notes" hint="The player never sees these." error={error}><textarea rows={4} maxLength={2000} value={text} onChange={event => setText(event.target.value)} /></Field>
    <Button type="submit" variant="outline" className="mt-3" busy={busy} disabled={!unsaved}>Save notes</Button>
  </form></Card>;
}
