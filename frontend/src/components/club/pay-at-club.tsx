'use client';

import { ContactButtons } from './contact-buttons';
import { Notice } from '@/components/ui/surface';
import type { ClubSite, CreditUse, Wallet } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

/** How a club that takes no online payment is paid, with the way to reach it. */
export const PayAtClub = ({ club, use, className }: { club: ClubSite; use: CreditUse; className?: string }) =>
  <Notice tone="warning" title={`${club.name} doesn’t take payment online`} className={className}>
    <p className="mb-3">You book here with credits{use === 'TABLE' && club.passPlans.length > 0 && ' or a membership'}. Get them from the club first: contact them and pay them directly, and they add it to your Courtly account.</p>
    <ContactButtons club={club} />
  </Notice>;

/** The same, before anyone chooses a time. Not for people who can pay already. */
export function PayAtClubFirst({ club, use }: { club: ClubSite; use: CreditUse }) {
  const { me } = useSession();
  const wallet = useApi<Wallet>(me && !club.onlinePayment ? `/clubs/${club.slug}/wallet` : null);
  if (club.onlinePayment || me === undefined) return null;
  if (me && (!wallet.data || wallet.data.usable[use] > 0 || (use === 'TABLE' && wallet.data.passes.length > 0))) return null;
  return <PayAtClub club={club} use={use} className="mb-7" />;
}
