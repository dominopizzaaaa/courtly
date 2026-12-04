import { formatInTimeZone } from 'date-fns-tz';
import type { Tier } from '../contract';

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
