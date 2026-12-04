import { describe, expect, it } from 'vitest';
// The rule itself. Only its type-free maths is loaded, never by the app.
import { tablePrice } from '../../backend/src/pricing';
import { previewTablePrice } from '../src/lib/booking/price-preview';

const tiers = [
  { hourlyPrice: 1200, peakPrices: [] },
  { hourlyPrice: 1250, peakPrices: [{ weekdays: [1, 2, 3, 4, 5], startMinute: 18 * 60, endMinute: 22 * 60, hourlyPrice: 1575 }] },
  { hourlyPrice: 1400, peakPrices: [{ weekdays: [0, 6], startMinute: 0, endMinute: 1440, hourlyPrice: 1800 }, { weekdays: [0], startMinute: 600, endMinute: 690, hourlyPrice: 2001 }] },
];

describe('the price shown while choosing', () => {
  it('matches the server for every half hour of a week, every length and every zone', () => {
    for (const timezone of ['Asia/Singapore', 'Europe/London', 'America/New_York']) for (const tier of tiers) for (const minutes of [30, 60, 90, 150, 180]) {
      for (let step = 0; step < 7 * 48; step += 1) {
        const startAt = new Date(Date.parse('2026-10-22T16:00:00Z') + step * 1_800_000);
        expect(previewTablePrice(tier, startAt.toISOString(), minutes, timezone)).toBe(tablePrice({ timezone }, tier, startAt, minutes));
      }
    }
  });
  it('charges peak only for the part inside it', () => {
    // Friday 5 pm to 7 pm in Singapore, peak from 6 pm.
    expect(previewTablePrice(tiers[1]!, '2026-12-04T09:00:00Z', 120, 'Asia/Singapore')).toBe(1250 + 1575);
  });
});
