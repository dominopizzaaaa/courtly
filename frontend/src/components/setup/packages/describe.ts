import type { CreditUse, TimeWindow } from '@/lib/contract';
import { credits as creditText, duration, money } from '@/lib/utils';
import { windowLabel } from '../time-windows';

/** Plain sentences about packages and memberships, so a club sees what it is
 * really offering while it types. */

type Priced = { name: string };
export type Prices = { tiers: Array<Priced & { hourlyPrice: number }>; classes: Array<Priced & { price: number }>; coaching: Array<Priced & { price: number }> };

export const allUses: Array<{ value: CreditUse; label: string }> = [{ value: 'TABLE', label: 'Tables' }, { value: 'CLASS', label: 'Classes' }, { value: 'COACHING', label: '1-1 coaching' }];
export const usesText = (uses: CreditUse[]) => (uses.length ? `Only for ${allUses.filter(use => uses.includes(use.value)).map(use => (use.value === 'COACHING' ? use.label : use.label.toLowerCase())).join(' and ')}` : 'For tables, classes and 1-1 coaching');

const works = (uses: CreditUse[], use: CreditUse) => !uses.length || uses.includes(use);
const times = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** "S$120 gives 144 credits = 12 hours on Normal". Uses the first thing the
 * credits can pay for, tables before classes before coaching. */
export function packageExample(price: number, credits: number, uses: CreditUse[], prices: Prices): string {
  const gives = `${money(price)} gives ${creditText(credits)}`;
  const tier = works(uses, 'TABLE') ? prices.tiers.find(item => item.hourlyPrice > 0) : undefined;
  // Tables are booked by the half hour.
  if (tier) { const hours = Math.floor((credits / tier.hourlyPrice) * 2) / 2; if (hours) return `${gives} = ${hours < 1 ? '30 minutes' : duration(hours * 60)} on ${tier.name}`; }
  const type = [...(works(uses, 'CLASS') ? prices.classes : []), ...(works(uses, 'COACHING') ? prices.coaching : [])].find(item => item.price > 0 && item.price <= credits);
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
  return `${tables}, ${plan.windows.length ? plan.windows.map(windowLabel).join('; ') : 'any time you are open'}, for ${times(plan.durationDays, 'day')}${plan.maxBookingsPerDay ? `, up to ${times(plan.maxBookingsPerDay, 'booking')} a day` : ', as often as they like'}.`;
}
