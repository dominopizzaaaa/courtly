import type { TimeWindow } from '@/lib/contract';
import { windowText } from '@/lib/money-text';
import { credits as creditText, duration, money } from '@/lib/utils';

/** Plain sentences about packages and memberships, so a club sees what it is
 * really offering while it types. */

type Priced = { name: string };
export type Prices = { tiers: Array<Priced & { hourlyPrice: number }>; classes: Array<Priced & { price: number }>; coaching: Array<Priced & { price: number }> };

const times = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** "S$120 gives 144 credits = 12 hours on Normal". Uses the first thing the
 * credits can pay for, tables before classes before coaching. */
export function packageExample(price: number, credits: number, prices: Prices): string {
  const gives = `${money(price)} gives ${creditText(credits)}`;
  const tier = prices.tiers.find(item => item.hourlyPrice > 0);
  // Tables are booked by the half hour.
  if (tier) { const hours = Math.floor((credits / tier.hourlyPrice) * 2) / 2; if (hours) return `${gives} = ${hours < 1 ? '30 minutes' : duration(hours * 60)} on ${tier.name}`; }
  const type = [...prices.classes, ...prices.coaching].find(item => item.price > 0 && item.price <= credits);
  return type ? `${gives} = ${times(Math.floor(credits / type.price), 'session')} of ${type.name}` : gives;
}
/** How much more the credits are worth than they cost. */
export function packageBonus(price: number, credits: number) {
  if (!price || credits === price) return null;
  const percent = Math.round(((credits - price) / price) * 100);
  return credits > price ? `${percent || 'Under 1'}% extra` : 'Worth less than it costs';
}
export const validityText = (days: number | null) => (days === null ? 'Never expires' : `Valid for ${times(days, 'day')}`);

export function passExample(plan: { tierNames: string[]; windows: TimeWindow[]; durationDays: number; maxBookingsPerDay: number | null }) {
  const tables = plan.tierNames.length ? `${plan.tierNames.join(' and ')} tables` : 'Tables';
  return `${tables}, ${plan.windows.length ? plan.windows.map(windowText).join('; ') : 'any time you are open'}, for ${times(plan.durationDays, 'day')}${plan.maxBookingsPerDay ? `, up to ${times(plan.maxBookingsPerDay, 'booking')} a day` : ', as often as they like'}.`;
}
