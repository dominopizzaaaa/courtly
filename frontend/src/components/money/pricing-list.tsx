import { BuyButton } from './buy-button';
import { Card } from '@/components/ui/surface';
import type { ClubSite, OrderItem } from '@/lib/contract';
import { topUpValidity, windowText } from '@/lib/money-text';
import { credits, money } from '@/lib/utils';

type Offer = { id: string; heading: string; name: string; description: string; price: number; creditsGiven?: number; lines: string[]; saving: number; item: OrderItem };
const count = (amount: number, word: string) => `${amount} ${word}${amount === 1 ? '' : 's'}`;

/** Everything a club sells in advance, with what each one gives and limits. */
export function PricingList({ club }: { club: Pick<ClubSite, 'slug' | 'currency' | 'packages' | 'passPlans' | 'tiers' | 'onlinePayment'> }) {
  const offers: Offer[] = [
    ...club.packages.map((offer): Offer => ({
      id: offer.id, heading: 'Buy credits', name: '', description: '', price: offer.price, creditsGiven: offer.credits, saving: offer.credits - offer.price,
      lines: ['For any booking at this club', topUpValidity(offer.validityDays)],
      item: { kind: 'PACKAGE', packageId: offer.id },
    })),
    ...club.passPlans.map((plan): Offer => ({
      id: plan.id, heading: 'Memberships', name: plan.name, description: plan.description, price: plan.price, saving: 0,
      lines: [
        `Free ${club.tiers.filter(tier => plan.tierIds.includes(tier.id)).map(tier => tier.name).join(' and ')} tables`.replace('  ', ' '),
        ...(plan.windows.length ? plan.windows.map(windowText) : ['Any opening time']),
        ...(plan.maxBookingsPerDay ? [`Up to ${count(plan.maxBookingsPerDay, 'booking')} a day`] : []), `Lasts ${count(plan.durationDays, 'day')}, doesn’t renew by itself`,
      ],
      item: { kind: 'PASS', passPlanId: plan.id },
    })),
  ];
  if (!offers.length) return null;
  return <div className="space-y-10">
    {[...new Set(offers.map(offer => offer.heading))].map(heading => <section key={heading}>
      <h2 className="mb-4 text-xl font-semibold tracking-tight">{heading}</h2>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{offers.filter(offer => offer.heading === heading).map(offer => <li key={offer.id}><Card className="flex h-full flex-col">
        {offer.name && <h3 className="font-semibold">{offer.name}</h3>}
        <p className="mt-1 text-3xl font-semibold tracking-tight">{offer.creditsGiven === undefined ? money(offer.price, club.currency) : `${credits(offer.creditsGiven)} for ${money(offer.price, club.currency)}`}</p>
        {offer.saving > 0 && offer.price > 0 && <p className="mt-1 text-sm font-semibold text-success">{credits(offer.saving)} extra</p>}
        {offer.description && <p className="mt-3 text-sm text-muted">{offer.description}</p>}
        <ul className="mb-5 mt-3 flex-1 space-y-1 text-sm">{offer.lines.map(line => <li key={line}>{line}</li>)}</ul>
        {club.onlinePayment && (offer.price > 0
          ? <BuyButton slug={club.slug} item={offer.item} className="w-full" aria-label={`Buy ${offer.creditsGiven === undefined ? offer.name : credits(offer.creditsGiven)} for ${money(offer.price, club.currency)}`}>{offer.item.kind === 'PACKAGE' ? 'Buy credits' : 'Buy membership'}</BuyButton>
          : <p className="text-sm text-muted">Ask the club for this one.</p>)}
      </Card></li>)}</ul>
    </section>)}
  </div>;
}
