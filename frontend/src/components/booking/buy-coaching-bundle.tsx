'use client';

import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { apiPost, errorCode, errorMessage, unknownWriteMessage } from '@/lib/api';
import type { BuyCoachingBundleInput, ClubSite, Quote } from '@/lib/contract';
import { previewHourlyPrice } from '@/lib/booking/price-preview';
import { credits, duration } from '@/lib/utils';

export function BuyCoachingBundle({ club, coachingTypeId, sessionName, offer, singlePrice, hourlyPrice, disabled, onBought, reload, title }: {
  club: ClubSite; coachingTypeId?: string; sessionName: string; offer: Omit<NonNullable<Quote['bundleOffer']>, 'balance'> & { balance?: number };
  title?: string;
  singlePrice: number; /** The coach's hourly price, for an hours bundle. */ hourlyPrice?: number; disabled: boolean; onBought: (purchaseId: string) => Promise<void>; reload: () => Promise<unknown>;
}) {
  const heading = useId();
  const Heading = title ? 'h3' : 'h2';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const hourly = offer.minutes !== undefined;
  const amount = hourly ? duration(offer.minutes!) : `${offer.sessions} sessions`;
  const savings = hourly ? (hourlyPrice === undefined ? 0 : previewHourlyPrice(hourlyPrice, offer.minutes!) - offer.credits) : singlePrice * offer.sessions - offer.credits;
  const short = offer.balance === undefined ? null : offer.credits - offer.balance;

  async function buy() {
    if (disabled || busy || short === null || short > 0) return;
    const request = {
      tierId: offer.tierId, expectedCredits: offer.credits,
      ...(hourly ? { expectedMinutes: offer.minutes } : { coachingTypeId, expectedSessions: offer.sessions }),
    };
    const body = JSON.stringify(request);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setError(null);
    try {
      const purchase = await apiPost<{ id: string }>(`/clubs/${club.slug}/coaching-bundles`, { ...request, idempotencyKey: attempt.current.key } satisfies BuyCoachingBundleInput);
      await onBought(purchase.id);
      attempt.current = null;
      setOpen(false);
    } catch (cause) {
      const message = errorMessage(cause);
      setError(message === unknownWriteMessage ? 'The connection dropped. Press Buy again to check this purchase. It won’t charge you twice.' : message);
      const code = errorCode(cause);
      setStale(code === 'QUOTE_CHANGED' || code === 'NOT_ENOUGH_CREDITS');
    } finally {
      setBusy(false);
    }
  }

  async function checkOffer() {
    setBusy(true);
    try { await reload(); }
    finally { setOpen(false); setStale(false); setBusy(false); }
  }

  return <section aria-labelledby={heading} className="rounded-2xl border border-line bg-surface p-4">
    <Heading id={heading} className="font-semibold">{title ?? 'Coaching bundle'}</Heading>
    <p className="mt-1">{amount} for {credits(offer.credits)}{savings > 0 && `, saving ${credits(savings)}`}.</p>
    <p className="mt-1 text-sm text-muted">{hourly
      ? `Use the time for 1-1 coaching with any ${offer.tierName} coach. Unused time does not expire.`
      : `Use one session each time you book ${sessionName} with a ${offer.tierName} coach. Sessions do not expire.`}</p>
    {short === null ? null : short > 0 ? <p className="mt-2 text-sm text-muted">
      You need {credits(short)} more to buy this bundle.{' '}
      {club.onlinePayment && club.packages.some(pack => pack.price > 0) ? <Link href={`/c/${club.slug}/pricing`} className="tap-around font-semibold underline underline-offset-4">Buy credits</Link>
        : 'Ask the club to add credits.'}
    </p> : <Button variant="outline" className="mt-3" disabled={disabled}
      aria-label={title ? `Buy prepaid hours for ${title}` : undefined}
      onClick={() => { setError(null); setStale(false); setOpen(true); }}>{title ? 'Buy prepaid hours' : 'Buy bundle'}</Button>}
    <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
      <DialogContent>
        <DialogTitle className="text-xl font-semibold tracking-tight">Buy {hourly ? `${amount} of ${title ? `${title} ` : ''}coaching` : `${offer.sessions} coaching sessions`}?</DialogTitle>
        <DialogDescription className="mt-2 text-muted">You’ll spend {credits(offer.credits)} from your balance at {club.name}. {hourly ? 'Your prepaid time appears in your wallet.' : 'After buying, you can use a session for this booking.'}</DialogDescription>
        {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          {stale ? <Button busy={busy} onClick={() => void checkOffer()}>Check offer</Button>
            : <Button busy={busy} disabled={disabled || short === null || short > 0} onClick={() => void buy()}>Buy for {credits(offer.credits)}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}
