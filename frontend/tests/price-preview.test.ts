import { describe, expect, it } from 'vitest';
// The rule itself. Only its type-free maths is loaded, never by the app.
import { hourlyAmount, tablePrice } from '../../backend/src/pricing';
import { club } from '../e2e/fixtures/club';
import { cheapestTable, previewHourlyPrice, previewTablePrice } from '../src/lib/booking/price-preview';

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
  it('prices hourly 1-1 coaching like the server for every length', () => {
    for (const rate of [0, 1, 999, 8333, 10_000, 12_345]) for (let minutes = 30; minutes <= 24 * 60; minutes += 30) {
      expect(previewHourlyPrice(rate, minutes)).toBe(hourlyAmount(rate, minutes));
    }
  });

  it('charges peak only for the part inside it', () => {
    // Friday 5 pm to 7 pm in Singapore, peak from 6 pm.
    expect(previewTablePrice(tiers[1]!, '2026-12-04T09:00:00Z', 120, 'Asia/Singapore')).toBe(1250 + 1575);
  });
  it('for any free table is the cheapest one that is free then, not the cheapest kind', () => {
    const tables = club.outlets[0]!.floors.flatMap(floor => floor.tables);
    const any = (numbers: number[], startAt = '2026-12-11T02:00:00Z') => { const found = cheapestTable(club, tables.filter(table => numbers.includes(table.number)), startAt, 60); return found && [found.table.number, found.price]; };
    expect(any([8, 3, 2, 5])).toEqual([2, 1200]);
    expect(any([8, 5, 6])).toEqual([5, 1400]);
    expect(any([8, 5, 6], '2026-12-11T11:00:00Z')).toEqual([8, 1600]); // Friday 7 pm, Premium costs more
    expect(any([])).toBeNull();
  });
});
