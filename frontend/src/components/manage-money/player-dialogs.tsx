'use client';

import { useEffect, useRef, useState } from 'react';
import { FormDialog } from '@/components/money/form-dialog';
import { CheckRow, Field, MoneyInput, Segmented } from '@/components/ui/form';
import { LoadError, Loading, Notice } from '@/components/ui/surface';
import { api, ApiError, apiPatch, apiPost } from '@/lib/api';
import type { AdjustCreditsInput, CounterSaleInput, CreditUse, PlayerDetail, Sellable, Wallet } from '@/lib/contract';
import { creditUseLabel } from '@/lib/credit-use';
import { useApi } from '@/lib/use-api';
import { atClubMinute, credits, dateKey, money } from '@/lib/utils';

type Props = { slug: string; player: PlayerDetail; open: boolean; onClose: () => void; onChange: (player: PlayerDetail) => void };
/** Credits last through the whole of the day that was picked. */
const endOfDay = (key: string) => atClubMinute(key, 1439, 'Asia/Singapore').toISOString();
const today = () => dateKey();

/** Pressing again after a lost answer must not sell or give twice, so one
 * change keeps its key until something other than its note differs, or the
 * dialog is opened again.
 * The player is also read again, so the dialog shows what did go through. */
function useStaffWrite({ slug, player, open, onChange }: Props) {
  const attempt = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => { if (open) attempt.current = null; }, [open]);
  const path = `/clubs/${slug}/manage/players/${player.userId}`;
  return async (what: 'sales' | 'credits', input: CounterSaleInput | AdjustCreditsInput) => {
    const body = JSON.stringify({ ...input, note: '' });
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    try { onChange(await apiPost<PlayerDetail>(`${path}/${what}`, { ...input, idempotencyKey: attempt.current.key })); }
    catch (cause) {
      if (cause instanceof ApiError && cause.status >= 500) await api<PlayerDetail>(path).then(onChange, () => undefined);
      throw cause;
    }
  };
}

/** Sell or give credits or a membership after the player paid in person. */
export function SaleDialog(props: Props) {
  const { slug, player, open, onClose } = props;
  const write = useStaffWrite(props);
  const catalogue = useApi<Sellable>(open ? `/clubs/${slug}/manage/sellable` : null);
  const [picked, setPicked] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { if (open) { setPicked(''); setAmount(null); setNote(''); } }, [open]);
  const choices = [
    ...(catalogue.data?.packages ?? []).map(offer => ({ id: offer.id, name: offer.name, price: offer.price, gives: [credits(offer.credits), creditUseLabel(offer.usableFor)].filter(Boolean).join('. '), item: { kind: 'PACKAGE', packageId: offer.id } as CounterSaleInput['item'] })),
    ...(catalogue.data?.passPlans ?? []).map(plan => ({ id: plan.id, name: plan.name, price: plan.price, gives: `Membership for ${plan.durationDays} days`, item: { kind: 'PASS', passPlanId: plan.id } as CounterSaleInput['item'] })),
  ];
  const choice = choices.find(row => row.id === picked);
  return <FormDialog open={open} onClose={onClose} title={`Sell to ${player.name}`} submitLabel={!choice || amount === null ? 'Record sale' : amount ? `Record ${money(amount)} paid` : 'Give it for free'} disabled={!choice || amount === null}
    description={<>For cash or a transfer you have already received. The player gets it at once. {player.name} has {credits(player.balance)} now.</>}
    onSubmit={() => write('sales', { item: choice!.item, amount: amount!, note })}>
    {catalogue.error ? <LoadError message={catalogue.error} retry={catalogue.reload} /> : !catalogue.data ? <Loading /> : !choices.length ? <Notice>There is nothing on sale yet. Set up a credit top-up or membership first.</Notice> : <>
      <Field label="What"><select required value={picked} onChange={event => { setPicked(event.target.value); setAmount(choices.find(row => row.id === event.target.value)?.price ?? null); }}>
        <option value="" disabled>Choose…</option>{choices.map(row => <option key={row.id} value={row.id}>{row.name}, {money(row.price)}</option>)}</select></Field>
      {choice && <p className="text-sm text-muted">{choice.gives}</p>}
      <Field label="Amount you were paid" hint="Change it for a discount, or 0 to give it for free."><MoneyInput required value={amount} onChange={setAmount} /></Field>
      <Field label="Note" hint="Only your team sees this." optional><input maxLength={300} value={note} onChange={event => setNote(event.target.value)} placeholder="Cash" /></Field>
    </>}
  </FormDialog>;
}

const uses: Array<{ use: CreditUse; label: string }> = [{ use: 'TABLE', label: 'Tables' }, { use: 'CLASS', label: 'Classes' }, { use: 'COACHING', label: '1-1 coaching' }];
export function CreditsDialog(props: Props) {
  const { player, open, onClose } = props;
  const write = useStaffWrite(props);
  const [way, setWay] = useState<'ADD' | 'TAKE'>('ADD');
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [until, setUntil] = useState('');
  const [usableFor, setUsableFor] = useState<CreditUse[]>(uses.map(row => row.use));
  useEffect(() => { if (open) { setWay('ADD'); setAmount(null); setNote(''); setUntil(''); setUsableFor(uses.map(row => row.use)); } }, [open]);
  const input: AdjustCreditsInput = way === 'TAKE' ? { amount: -(amount ?? 0), note } : {
    amount: amount ?? 0, note, expiresAt: until ? endOfDay(until) : null, usableFor: usableFor.length === uses.length ? [] : usableFor,
  };
  return <FormDialog open={open} onClose={onClose} title="Add or take credits" submitLabel={`${way === 'ADD' ? 'Add' : 'Take'} ${amount ? credits(amount) : 'credits'}`} danger={way === 'TAKE'} disabled={!amount || !note.trim() || (way === 'ADD' && !usableFor.length)}
    description={<>{player.name} has {credits(player.balance)}. One credit is worth S$1.</>}
    onSubmit={() => write('credits', input)}>
    <Segmented label="Add or take" value={way} onChange={setWay} options={[{ value: 'ADD', label: 'Add' }, { value: 'TAKE', label: 'Take away' }]} />
    <Field label="How many credits"><MoneyInput prefix="" required value={amount} onChange={setAmount} /></Field>
    <Field label="Reason" hint={`${player.name} sees this.`}><input required maxLength={300} value={note} onChange={event => setNote(event.target.value)} /></Field>
    {way === 'ADD' && <>
      <Field label="Use by" hint="Leave empty for credits that don’t expire." optional><input type="date" min={today()} value={until} onChange={event => setUntil(event.target.value)} /></Field>
      <fieldset><legend className="text-sm font-semibold">Works for</legend><div className="mt-2 space-y-2">{uses.map(row => <CheckRow key={row.use} label={row.label} checked={usableFor.includes(row.use)}
        onChange={event => setUsableFor(event.target.checked ? [...usableFor, row.use] : usableFor.filter(use => use !== row.use))} />)}</div></fieldset>
    </>}
  </FormDialog>;
}

export function ExpiryDialog({ slug, lot, onClose, onChange }: { slug: string; lot: Wallet['lots'][number] | null; onClose: () => void; onChange: (player: PlayerDetail) => void }) {
  const [until, setUntil] = useState('');
  useEffect(() => { setUntil(lot?.expiresAt ? dateKey(lot.expiresAt) : ''); }, [lot]);
  return <FormDialog open={lot !== null} onClose={onClose} title="Change the end date" submitLabel="Save" description={lot && <>{credits(lot.remaining)} from {lot.label}.</>}
    onSubmit={async () => onChange(await apiPatch<PlayerDetail>(`/clubs/${slug}/manage/credit-lots/${lot!.id}`, { expiresAt: until ? endOfDay(until) : null }))}>
    <Field label="Use by" hint="Leave empty so they never expire." optional><input type="date" min={today()} value={until} onChange={event => setUntil(event.target.value)} /></Field>
  </FormDialog>;
}
