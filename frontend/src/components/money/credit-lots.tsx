import type { ReactNode } from 'react';
import type { CreditHistoryItem, PassSummary, Wallet } from '@/lib/contract';
import { creditUseLabel, usableText } from '@/lib/credit-use';
import { longDate, windowText } from '@/lib/money-text';
import { cn, credits } from '@/lib/utils';

/** The same view of someone's credits for them and for the club's staff. */

export function Balance({ wallet }: { wallet: Wallet }) {
  const limits = usableText(wallet);
  return <>
    <p className="text-3xl font-semibold tracking-tight">{credits(wallet.balance)}</p>
    {limits && <p className="mt-1 text-sm text-muted">{limits.split(/(1-1)/u).map((part, index) => part === '1-1' ? <span key={index} className="whitespace-nowrap">{part}</span> : part)}</p>}
  </>;
}

export const LotList = ({ lots, action }: { lots: Wallet['lots']; action?: (lot: Wallet['lots'][number]) => ReactNode }) => <ul className="divide-y divide-line">
  {lots.map(lot => <li key={lot.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
    <div className="min-w-0"><p className="font-semibold">{credits(lot.remaining)}{lot.remaining < lot.granted && <span className="font-normal text-muted"> left of {credits(lot.granted)}</span>}</p>
      <p className="text-muted">{[lot.label, creditUseLabel(lot.usableFor), lot.expiresAt ? `Use by ${longDate(lot.expiresAt)}` : 'Doesn’t expire'].filter(Boolean).join('. ')}</p></div>
    {action?.(lot)}
  </li>)}
</ul>;

export const PassList = ({ passes, action }: { passes: PassSummary[]; action?: (pass: PassSummary) => ReactNode }) => <ul className="divide-y divide-line">
  {passes.map(pass => <li key={pass.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm"><div className="min-w-0"><p className="font-semibold wrap-anywhere">{pass.name}</p>
    <p className="text-muted">{[
      Date.parse(pass.startsAt) > Date.now() ? `Starts ${longDate(pass.startsAt)}, ends ${longDate(pass.endsAt)}` : `Until ${longDate(pass.endsAt)}`,
      ...(pass.windows.length ? pass.windows.map(windowText) : ['Any opening time']), ...(pass.maxBookingsPerDay ? [`Up to ${pass.maxBookingsPerDay} a day`] : []),
    ].join('. ')}</p></div>{action?.(pass)}</li>)}
</ul>;

export const HistoryList = ({ items }: { items: CreditHistoryItem[] }) => <ul className="divide-y divide-line">
  {items.map(item => <li key={item.id} className="flex items-start justify-between gap-4 py-2.5 text-sm">
    <div className="min-w-0"><p className="wrap-anywhere">{item.label}</p><p className="text-muted">{longDate(item.createdAt)}</p></div>
    <p className={cn('shrink-0 font-semibold tabular-nums', item.delta > 0 && 'text-success')}>{item.delta > 0 ? '+' : '−'}{credits(Math.abs(item.delta))}</p>
  </li>)}
</ul>;
