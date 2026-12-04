'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { HandCoins } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ApiError, keepPayment, loadOperationsInbox, reversePayment } from '@/lib/api';
import type { OperationsInboxItem } from '@/lib/types';
import { ConfirmActionDialog, errorMessage } from './management-ui';

type Decision = { item: OperationsInboxItem; kind: 'refund' | 'keep' };

/**
 * Payments left over after a cancellation. The club decides what its policy
 * says; this only makes sure the money is not forgotten, and records the answer.
 * The list comes from the operations inbox, which derives it from the ledger.
 */
export function RefundsToReview({ canDecide, refresh, revision }: {
  canDecide: boolean; refresh: () => Promise<unknown>; /** Changes when the ledger does. */ revision: string;
}) {
  const headingId = useId();
  const [items, setItems] = useState<OperationsInboxItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (cursor?: string, isCurrent: () => boolean = () => true) => {
    try {
      const result = await loadOperationsInbox({ category: 'refund', limit: 30, cursor });
      if (!isCurrent()) return;
      setItems(previous => cursor ? [...previous, ...result.items] : result.items);
      setNextCursor(result.nextCursor);
      setError('');
    } catch (cause) {
      // An API from before this feature rejects the category; it has no list to show.
      if (isCurrent()) setError(cause instanceof ApiError && cause.status === 400 ? '' : errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    let current = true;
    void load(undefined, () => current);
    return () => { current = false; };
  }, [load, revision]);

  function decide(item: OperationsInboxItem, kind: Decision['kind']) {
    setReason(kind === 'refund' ? 'Refunded after cancellation' : '');
    setDecision({ item, kind });
  }

  async function confirm() {
    if (!decision) return;
    setBusy(true);
    try {
      if (decision.kind === 'refund') await reversePayment(decision.item.entityId, reason.trim());
      else await keepPayment(decision.item.entityId, reason.trim());
      toast.success(decision.kind === 'refund' ? 'Refund recorded' : 'Payment kept');
      setDecision(null);
      await Promise.all([load(), refresh()]);
    } catch (cause) { toast.error(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  if (error) return <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 p-4"><p role="alert" className="text-xs text-red-700">Refunds to review could not be loaded. {error}</p><Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button></div>;
  if (!items.length) return null;

  return <section className="mb-5 rounded-xl border border-[#eee5cd] bg-[#fbf8ef] p-4 sm:p-5" aria-labelledby={headingId}>
    <div className="flex items-start gap-3">
      <HandCoins size={18} className="mt-0.5 shrink-0 text-[#7d6532]" aria-hidden="true" />
      <div><h2 id={headingId} className="!text-[15px] text-[#4f452d]">Refunds to review</h2><p className="!mt-1 text-xs leading-relaxed text-[#6b5f42]">These were paid for, then cancelled. Decide under your cancellation policy. Cash and bank transfers must be returned by you; a Stripe payment is refunded when you record it.</p></div>
    </div>
    <ul className="mt-4 divide-y divide-[#eadfc3]">
      {items.map(item => {
        const inProgress = item.severity === 'info';
        return <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
          <p className="min-w-0 break-words text-xs font-medium text-[#4f452d]">{item.detail}</p>
          {inProgress ? <span className="text-[11px] text-[#6b5f42]">Refund in progress</span>
            : canDecide ? <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" aria-label={`Keep payment: ${item.detail}`} onClick={() => decide(item, 'keep')}>Keep payment</Button>
              <Button size="sm" aria-label={`Record refund: ${item.detail}`} onClick={() => decide(item, 'refund')}>Record refund</Button>
            </div> : <span className="text-[11px] text-[#6b5f42]">Waiting for someone who can reverse payments</span>}
        </li>;
      })}
    </ul>
    {nextCursor && <div className="mt-3 flex justify-center"><Button variant="ghost" size="sm" onClick={() => void load(nextCursor)}>Load more refunds</Button></div>}
    <ConfirmActionDialog
      open={!!decision}
      title={decision?.kind === 'keep' ? 'Keep this payment?' : 'Record this refund?'}
      description={decision?.kind === 'keep'
        ? `${decision.item.detail}. The payment stays in your books and leaves this list. Your name, the time and the reason are recorded.`
        : `${decision?.item.detail ?? ''}. This reverses the payment in your books. If it was cash or a bank transfer, return the money yourself; a Stripe payment is sent back to the card.`}
      inputLabel={decision?.kind === 'keep' ? 'Reason under your policy' : 'Reason'}
      inputValue={reason} onInputChange={setReason} inputRequired
      confirmLabel={decision?.kind === 'keep' ? 'Keep payment' : 'Record refund'}
      destructive={decision?.kind === 'refund'} busy={busy}
      onClose={() => setDecision(null)} onConfirm={() => void confirm()}
    />
  </section>;
}
