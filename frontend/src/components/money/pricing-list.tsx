'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, Notice } from '@/components/ui/surface';
import { signInHref } from '@/lib/account-security';
import { apiPost, errorMessage } from '@/lib/api';
import { windowText } from '@/lib/club-page';
import type { ClubSite, OrderDetail, OrderItem } from '@/lib/contract';
import { creditUseLabel } from '@/lib/credit-use';
import { useSession } from '@/lib/session';
import { credits, money } from '@/lib/utils';

/** Stand-in until the money slice's version replaces it: what can be bought, and buying it. */
export function PricingList({ club }: { club: ClubSite }) {
  const { me } = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function buy(id: string, item: OrderItem) {
    if (!me) return router.push(signInHref(window.location.pathname + window.location.search));
    setBusy(id); setError(null);
    try { router.push(`/orders/${(await apiPost<OrderDetail>(`/clubs/${club.slug}/orders`, { item })).id}`); }
    catch (cause) { setError(errorMessage(cause)); setBusy(null); }
  }
  const offers = [
    ...club.packages.map(item => ({ id: item.id, kind: item.category || 'Packages', name: item.name, price: item.price, order: { kind: 'PACKAGE', packageId: item.id } as OrderItem,
      lines: [credits(item.credits), creditUseLabel(item.usableFor), item.validityDays ? `Use within ${item.validityDays} days` : 'Doesn’t expire', item.description] })),
    ...club.passPlans.map(item => ({ id: item.id, kind: 'Memberships', name: item.name, price: item.price, order: { kind: 'PASS', passPlanId: item.id } as OrderItem,
      lines: [`${item.durationDays} days`, club.tiers.filter(tier => item.tierIds.includes(tier.id)).map(tier => tier.name).join(', '), ...item.windows.map(windowText), item.maxBookingsPerDay && `Up to ${item.maxBookingsPerDay} bookings a day`, item.description] })),
  ];
  return <div className="space-y-10">{error && <Notice tone="danger">{error}</Notice>}{[...new Set(offers.map(offer => offer.kind))].map(kind => <section key={kind}>
    <h2 className="mb-4 text-xl font-semibold tracking-tight">{kind}</h2>
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{offers.filter(offer => offer.kind === kind).map(offer => <li key={offer.id}><Card className="flex h-full flex-col">
      <h3 className="font-semibold">{offer.name}</h3><p className="mt-1 text-3xl font-semibold tracking-tight">{money(offer.price, club.currency)}</p>
      <ul className="mt-3 flex-1 space-y-1 text-sm text-muted">{offer.lines.filter(Boolean).map(line => <li key={String(line)}>{line}</li>)}</ul>
      {club.onlinePayment && <Button className="mt-5" busy={busy === offer.id} disabled={busy !== null} aria-label={`Buy ${offer.name}`} onClick={() => void buy(offer.id, offer.order)}>Buy</Button>}
    </Card></li>)}</ul>
  </section>)}</div>;
}
