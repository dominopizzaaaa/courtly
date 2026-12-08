import { formatInTimeZone } from 'date-fns-tz';
import type { ClubSite, CoachCard, CoachingType, MapTable, Tier } from '../contract';

/** Preview of the API's hourly price, rounded to cents for the whole booking. */
export const previewHourlyPrice = (rate: number, minutes: number) => Math.round(rate * minutes / 60);

/** Fixed-length entries can still be booked after a coach moves to hourly pricing. */
export const previewCoachingPrice = (type: CoachingType, coach: Pick<CoachCard, 'memberId' | 'hourlyPrice'>) =>
  coach.hourlyPrice === undefined
    ? type.coachPrices.find(item => item.memberId === coach.memberId)?.price ?? type.price
    : previewHourlyPrice(coach.hourlyPrice, type.minutes);

/**
 * What a table will cost, shown while someone is still choosing. The API's
 * quote decides the real price. backend/src/pricing.ts owns this rule, and
 * tests/price-preview.test.ts runs both on the same cases so they cannot drift.
 */
export function previewTablePrice(tier: Pick<Tier, 'hourlyPrice' | 'peakPrices'>, startAt: string, minutes: number, timezone: string) {
  let doubled = 0;
  for (let offset = 0; offset < minutes; offset += 30) {
    const [weekday, hour, minute] = formatInTimeZone(new Date(Date.parse(startAt) + offset * 60_000), timezone, 'i H m').split(' ').map(Number) as [number, number, number];
    const at = hour * 60 + minute;
    const peaks = tier.peakPrices.filter(peak => peak.weekdays.includes(weekday % 7) && peak.startMinute <= at && at < peak.endMinute);
    doubled += peaks.length ? Math.max(...peaks.map(peak => peak.hourlyPrice)) : tier.hourlyPrice;
  }
  return Math.round(doubled / 2);
}

/** The table "any free table" means, as the API's cheapest() picks it. */
export function cheapestTable(club: Pick<ClubSite, 'tiers' | 'timezone'>, free: MapTable[], startAt: string, minutes: number) {
  return free.flatMap(table => {
    const tier = club.tiers.find(item => item.id === table.tierId);
    return tier ? [{ table, price: previewTablePrice(tier, startAt, minutes, club.timezone) }] : [];
  }).sort((a, b) => a.price - b.price || a.table.number - b.table.number)[0] ?? null;
}
