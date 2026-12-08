'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { BuyCoachingBundle } from './buy-coaching-bundle';
import { Button } from '@/components/ui/button';
import { LoadError, Loading } from '@/components/ui/surface';
import { signInHref } from '@/lib/account-security';
import type { ClubSite, Wallet } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { credits } from '@/lib/utils';

export function PrepaidCoachingHours({ club }: { club: ClubSite }) {
  const { me, problem, refresh } = useSession();
  const router = useRouter();
  const memberId = me?.clubs.find(role => role.slug === club.slug)?.memberId;
  const offers = club.coachingHourOffers?.filter(offer => offer.memberIds.some(id => id !== memberId)) ?? [];
  const wallet = useApi<Wallet>(me && offers.length ? `/clubs/${club.slug}/wallet` : null);
  const [bought, setBought] = useState<string | null>(null);
  if (!offers.length) return null;

  const balance = wallet.loading || wallet.error ? undefined : wallet.data?.balance;
  const accountError = problem ?? wallet.error;
  return <section id="prepaid-hours" aria-labelledby="prepaid-hours-title" className="mb-8 scroll-mt-24 space-y-3">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
      <h2 id="prepaid-hours-title" className="text-xl font-semibold tracking-tight">Prepaid 1-1 hours</h2>
      {balance !== undefined && <span className="text-sm text-muted">Your balance here: {credits(balance)}</span>}
    </div>
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {offers.map(offer => <li key={offer.tierId}>
        <BuyCoachingBundle club={club} title={offer.tierName} sessionName="1-1 coaching" offer={{ ...offer, sessions: 0, balance }}
          singlePrice={0} hourlyPrice={offer.hourlyPrice} disabled={balance === undefined}
          onBought={async () => { await wallet.reload(); setBought(offer.tierName); }}
          reload={async () => { router.refresh(); await wallet.reload(); }} />
      </li>)}
    </ul>
    {me === null && <Button asChild variant="outline"><Link href={signInHref(`/c/${club.slug}/coaching#prepaid-hours`)}>Sign in to buy prepaid hours</Link></Button>}
    {accountError && <LoadError message={accountError} retry={() => void (problem ? refresh() : wallet.reload())} />}
    {wallet.loading && <Loading label="Checking your club credits…" />}
    {bought && <p role="status" className="text-sm text-success">{bought} prepaid hours added. <Link href="/wallet" className="tap-around font-semibold underline underline-offset-4">View your wallet</Link></p>}
  </section>;
}
