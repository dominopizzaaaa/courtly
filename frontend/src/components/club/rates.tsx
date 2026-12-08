import { TierDot } from '@/components/booking/tier-dot';
import { previewCoachingPrice } from '@/lib/booking/price-preview';
import type { ClubSite } from '@/lib/contract';
import { windowText } from '@/lib/money-text';
import { duration, money } from '@/lib/utils';

/** What each kind of table costs an hour, peak times included. */
export const TableRates = ({ club }: { club: ClubSite }) => <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">{club.tiers.map(tier =>
  <li key={tier.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
    <div className="min-w-0 flex-1 basis-40"><p className="flex items-center gap-2.5 font-semibold"><TierDot color={tier.color} />{tier.name}</p>{tier.description && <p className="mt-0.5 text-sm text-muted">{tier.description}</p>}</div>
    <div className="text-right"><p><span className="text-lg font-semibold">{money(tier.hourlyPrice, club.currency)}</span> <span className="text-sm text-muted">an hour</span></p>
      {tier.peakPrices.map((peak, index) => <p key={index} className="text-sm"><span className="font-semibold">{money(peak.hourlyPrice, club.currency)}</span> <span className="text-muted">{windowText(peak)}</span></p>)}</div>
  </li>)}</ul>;

export const ClassRates = ({ club }: { club: ClubSite }) => <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">{club.classTypes.map(type =>
  <li key={type.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
    <div className="min-w-0 flex-1 basis-40"><p className="font-semibold">{type.name}</p><p className="text-sm text-muted">{[type.level, type.ageGroup, duration(type.minutes), `up to ${type.capacity} ${type.capacity === 1 ? 'person' : 'people'}`].filter(Boolean).join(' · ')}</p>{type.description && <p className="mt-1 whitespace-pre-line text-sm">{type.description}</p>}</div>
    <p><span className="text-lg font-semibold">{money(type.price, club.currency)}</span> <span className="text-sm text-muted">a class</span></p>
  </li>)}</ul>;

export function CoachingRates({ club }: { club: ClubSite }) {
  const hourly = new Map<string, { title: string; rate: number; names: string[] }>();
  for (const coach of club.coaches) {
    if (coach.hourlyPrice === undefined) continue;
    const title = coach.tierName ?? coach.name;
    const key = `${title}:${coach.hourlyPrice}`;
    const tier = hourly.get(key) ?? { title, rate: coach.hourlyPrice, names: [] };
    if (coach.tierName) tier.names.push(coach.name);
    hourly.set(key, tier);
  }
  const fixedPriceCoaches = club.coaches.filter(coach => coach.hourlyPrice === undefined);
  return <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
    {[...hourly].map(([key, tier]) => <li key={key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1 basis-40"><p className="font-semibold">{tier.title}</p><p className="text-sm text-muted">{[tier.names.join(', '), 'table included'].filter(Boolean).join(' · ')}</p></div>
      <p><span className="text-lg font-semibold">{money(tier.rate, club.currency)}</span> <span className="text-sm text-muted">an hour</span></p>
    </li>)}
    {fixedPriceCoaches.length > 0 && club.coachingTypes.map(type => {
    const prices = fixedPriceCoaches.map(coach => previewCoachingPrice(type, coach));
    const lowest = prices.length ? Math.min(...prices) : type.price;
    return <li key={type.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1 basis-40"><p className="font-semibold">{type.name}</p><p className="text-sm text-muted">{duration(type.minutes)} · table included</p>{type.description && <p className="mt-1 whitespace-pre-line text-sm">{type.description}</p>}</div>
      <p>{prices.some(price => price !== lowest) && <span className="text-sm text-muted">from </span>}<span className="text-lg font-semibold">{money(lowest, club.currency)}</span> <span className="text-sm text-muted">a session</span></p>
    </li>;
    })}
  </ul>;
}
