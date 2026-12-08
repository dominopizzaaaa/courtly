'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/money/form-dialog';
import { FormDialog as EditDialog } from '@/components/setup/form-dialog';
import { useItemForm } from '@/components/setup/use-item-form';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Field, MoneyInput } from '@/components/ui/form';
import { Badge, Card, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import { apiPatch, apiPost, errorMessage } from '@/lib/api';
import type { CoachHourlyRates, CoachPayDetail, CoachPaySession, EditInput } from '@/lib/contract';
import { longDate } from '@/lib/money-text';
import { useApi } from '@/lib/use-api';
import { atClubMinute, dateKey, duration, money, shortDate, time } from '@/lib/utils';
import { HourlyRates, OwedTime, hourlyPayText } from './coach-pay-terms';

const sessions = (count: number) => `${count} ${count === 1 ? 'session' : 'sessions'}`;

/** A coach's own pay: what is still to come, and what the club recorded. */
export function MyPayPage() {
  const { slug, memberId } = useClubRole();
  const pay = useApi<CoachPayDetail>(`/clubs/${slug}/manage/coach-pay/${memberId}`);
  if (pay.error && !pay.data) return <LoadError message={pay.error} retry={pay.reload} />;
  if (!pay.data) return <Loading />;
  const due = pay.data.unpaid.filter(row => row.due);
  return <>
    <PageHeader title="My pay" description="Sessions you have finished and what the club recorded paying you. The club pays you directly, outside Courtly." />
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <Card><p className="text-sm text-muted">Not paid yet</p><p className="text-3xl font-semibold tracking-tight">{money(pay.data.owed)}</p><OwedTime minutes={pay.data.owedMinutes} />
        {due.length ? <ul className="mt-3 divide-y divide-line border-t border-line">{due.map(row => <li key={row.bookingId} className="flex justify-between gap-4 py-3 text-sm"><SessionText session={row} /><span className="font-semibold">{money(row.pay)}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted">You’re all paid up.</p>}</Card>
      <div className="min-w-0 space-y-5">
        {pay.data.hourlyRates && <RateCard rates={pay.data.hourlyRates} />}
        <Payouts payouts={pay.data.payouts} />
      </div>
    </div>
  </>;
}

export function CoachPayDetailPage({ memberId }: { memberId: string }) {
  const role = useClubRole();
  const base = `/clubs/${role.slug}/manage`;
  const pay = useApi<CoachPayDetail>(`${base}/coach-pay/${memberId}`);
  const [left, setLeft] = useState<string[]>([]);
  const [paying, setPaying] = useState(false);
  const [editingRates, setEditingRates] = useState(false);
  const [undoing, setUndoing] = useState<CoachPayDetail['payouts'][number] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (pay.error && !pay.data) return <LoadError message={pay.error} retry={pay.reload} />;
  if (!pay.data) return <Loading />;
  const { data } = pay;
  const due = data.unpaid.filter(row => row.due);
  const skipped = data.unpaid.filter(row => !row.due);
  const chosen = due.filter(row => !left.includes(row.bookingId));
  const total = chosen.reduce((sum, row) => sum + row.pay, 0);
  async function setDue(row: CoachPaySession, coachPayDue: boolean) {
    setBusy(row.bookingId);
    try { await apiPatch(`${base}/bookings/${row.bookingId}`, { coachPayDue }); await pay.reload();
      // A cancelled session leaves both lists, so this is the way back.
      if (!coachPayDue) toast.success(`${row.title} won’t be paid`, { action: { label: 'Undo', onClick: () => void setDue(row, true) } }); } catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(null); }
  }
  return <>
    <PageHeader title={data.name} description={<Link href={`/manage/${role.slug}/coach-pay`} className="tap font-semibold underline underline-offset-4">All coaches</Link>} />
    <div className="grid items-start gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div className="space-y-5"><Card>
        <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm text-muted">Owed now</p><p className="text-3xl font-semibold tracking-tight">{money(data.owed)}</p><OwedTime minutes={data.owedMinutes} /></div>
          {due.length > 0 && <Button disabled={!chosen.length} onClick={() => setPaying(true)}>Record {money(total)} paid</Button>}</div>
        {due.length ? <fieldset className="mt-4 border-t border-line"><legend className="sr-only">Sessions to pay</legend><ul className="divide-y divide-line">{due.map(row => <li key={row.bookingId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm">
          <label className="flex min-w-0 flex-1 items-start gap-3 font-normal"><input type="checkbox" className="mt-0.5" checked={!left.includes(row.bookingId)} onChange={event => setLeft(event.target.checked ? left.filter(id => id !== row.bookingId) : [...left, row.bookingId])} /><SessionText session={row} /></label>
          <span className="font-semibold">{money(row.pay)}</span>
          <Button variant="ghost" size="sm" busy={busy === row.bookingId} onClick={() => void setDue(row, false)} aria-label={`Don’t pay for ${row.title}, ${shortDate(row.startAt)}`}>Don’t pay</Button>
        </li>)}</ul></fieldset> : <p className="mt-3 text-sm text-muted">Nothing to pay. Sessions show here once they have ended.</p>}</Card>
        {skipped.length > 0 && <Card><h2 className="font-semibold">Not being paid</h2><p className="mt-1 text-sm text-muted">Late cancellations and no-shows your rules don’t pay for, and sessions someone switched off.</p>
          <ul className="mt-2 divide-y divide-line">{skipped.map(row => <li key={row.bookingId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm"><span className="min-w-0 flex-1"><SessionText session={row} /></span><span className="text-muted">{money(row.pay)}</span>
            <Button variant="ghost" size="sm" busy={busy === row.bookingId} onClick={() => void setDue(row, true)} aria-label={`Pay for ${row.title}, ${shortDate(row.startAt)}`}>Pay after all</Button></li>)}</ul></Card>}
      </div>
      <div className="min-w-0 space-y-5">
        {data.hourlyRates && <RateCard rates={data.hourlyRates} onEdit={() => setEditingRates(true)} />}
        <Payouts payouts={data.payouts} onUndo={setUndoing} />
      </div>
    </div>
    {editingRates && data.hourlyRates && <RatesDialog rates={data.hourlyRates} reload={pay.reload} onClose={() => setEditingRates(false)}
      onSave={async input => {
        const updated = await apiPatch<CoachPayDetail>(`${base}/coach-pay/${memberId}/rates`, input);
        pay.setData(updated);
        return updated.hourlyRates;
      }} />}
    <PayDialog open={paying} name={data.name} total={total} count={chosen.length} onClose={() => setPaying(false)} onSubmit={async input => {
      try { pay.setData(await apiPost<CoachPayDetail>(`${base}/coach-pay/${memberId}/payouts`, { ...input, bookingIds: chosen.map(row => row.bookingId) })); } catch (cause) { void pay.reload(); throw cause; }
      setLeft([]); toast.success('Payment recorded');
    }} />
    <FormDialog open={undoing !== null} onClose={() => setUndoing(null)} danger title="Undo this payment record?" submitLabel="Undo"
      description={undoing && <>{money(undoing.amount)} for {sessions(undoing.sessionCount)}. The sessions become owed again. No money moves, and {data.name} is told.</>}
      onSubmit={async () => { pay.setData(await apiPost<CoachPayDetail>(`${base}/payouts/${undoing!.id}/reverse`)); toast.success('Payment record undone'); }} />
  </>;
}

const SessionText = ({ session }: { session: CoachPaySession }) => <span className="min-w-0">
  <span className="block wrap-anywhere font-semibold">{session.title}</span>
  <span className="block text-muted">{shortDate(session.startAt)}, {time(session.startAt)}{session.minutes ? ` · ${duration(session.minutes)}` : ''}{session.hourlyPay != null ? ` · ${hourlyPayText(session.hourlyPay)}` : ''}</span>
</span>;

function RateCard({ rates, onEdit }: { rates: CoachHourlyRates; onEdit?: () => void }) {
  return <Card>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Hourly rates</h2>
      {onEdit && <Button size="sm" variant="outline" onClick={onEdit}>Edit rates</Button>}
    </div>
    <HourlyRates rates={rates} />
    {(rates.oneToOneHourlyPay === null || rates.groupHourlyPay === null) && <p className="mt-3 text-sm text-muted">
      Sessions booked while a rate is not set are recorded without pay. Setting the rate pays them at that rate, unless they were already paid.
    </p>}
  </Card>;
}

function RatesDialog({ rates, reload, onClose, onSave }: {
  rates: CoachHourlyRates; reload: () => unknown; onClose: () => void;
  onSave: (input: EditInput<CoachHourlyRates>) => Promise<CoachHourlyRates | undefined>;
}) {
  const { value, edit, store, save, news } = useItemForm<CoachHourlyRates, CoachHourlyRates>({
    item: rates, read: item => item, write: form => form, reload,
    say: { oneToOneHourlyPay: ['1-1 coaching', hourlyPayText], groupHourlyPay: ['Group classes', hourlyPayText] },
  });
  async function submit() {
    if (await store(onSave, 'Hourly rates saved')) onClose();
  }
  return <EditDialog open onClose={onClose} title="Edit hourly rates" saveLabel="Save rates" save={save} news={news} onSave={() => void submit()}
    description="Bookings keep the rate they were made with. Sessions recorded without pay, because no rate was set, get the rate you set here.">
    <Field label="1-1 coaching per hour" optional>
      <MoneyInput value={value.oneToOneHourlyPay} onChange={oneToOneHourlyPay => edit({ oneToOneHourlyPay })} />
    </Field>
    <Field label="Group classes per hour" optional>
      <MoneyInput value={value.groupHourlyPay} onChange={groupHourlyPay => edit({ groupHourlyPay })} />
    </Field>
  </EditDialog>;
}

function Payouts({ payouts, onUndo }: { payouts: CoachPayDetail['payouts']; onUndo?: (payout: CoachPayDetail['payouts'][number]) => void }) {
  return <Card><h2 className="font-semibold">Paid so far</h2>{payouts.length ? <ul className="divide-y divide-line">{payouts.map(payout => <li key={payout.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
    <span className="min-w-0"><span className={payout.reversedAt ? 'block font-semibold line-through' : 'block font-semibold'}>{money(payout.amount)}</span><span className="block text-muted">{longDate(payout.paidAt)}, {sessions(payout.sessionCount)}</span>{payout.note && <span className="block wrap-anywhere">{payout.note}</span>}</span>
    {payout.reversedAt ? <Badge>Undone</Badge> : onUndo && <Button variant="ghost" size="sm" onClick={() => onUndo(payout)} aria-label={`Undo the ${money(payout.amount)} payment of ${longDate(payout.paidAt)}`}>Undo</Button>}
  </li>)}</ul> : <p className="mt-2 text-sm text-muted">No payments recorded yet.</p>}</Card>;
}

function PayDialog({ open, name, total, count, onClose, onSubmit }: { open: boolean; name: string; total: number; count: number; onClose: () => void; onSubmit: (input: { paidAt: string; note: string }) => Promise<void> }) {
  const [day, setDay] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { if (open) { setDay(dateKey()); setNote(''); } }, [open]);
  return <FormDialog open={open} onClose={onClose} title={`Record ${money(total)} paid to ${name}`} submitLabel="Record payment" disabled={!day}
    description={`For ${sessions(count)}. Pay ${name} first: Courtly only keeps the record and tells them.`}
    onSubmit={() => onSubmit({ paidAt: atClubMinute(day, 0, 'Asia/Singapore').toISOString(), note: note.trim() })}>
    <Field label="Date you paid"><input type="date" required max={dateKey()} value={day} onChange={event => setDay(event.target.value)} /></Field>
    <Field label="Note" hint={`${name} sees this.`} optional><input maxLength={300} value={note} onChange={event => setNote(event.target.value)} placeholder="Bank transfer" /></Field>
  </FormDialog>;
}
