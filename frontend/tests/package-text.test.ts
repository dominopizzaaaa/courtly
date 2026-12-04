import { expect, it } from 'vitest';
import { packageBonus, packageExample, passExample, usesText, validityText, type Prices } from '../src/components/setup/packages/describe';
import { hoursSummary } from '../src/components/setup/tables/opening-hours';
import { money } from '../src/lib/utils';

const prices: Prices = { tiers: [{ name: 'Normal', hourlyPrice: 1200 }], classes: [{ name: 'Beginner class', price: 7000 }], coaching: [{ name: '1-1 coaching', price: 8000 }] };

it('says what a package gives in things people know', () => {
  expect(packageExample(12000, 14400, [], prices)).toBe(`${money(12000)} gives 144 credits = 12 hours on Normal`);
  expect(packageExample(1000, 1900, ['TABLE'], prices)).toContain('= 1.5 hours on Normal');
  expect(packageExample(500, 700, ['TABLE'], prices)).toContain('= 30 minutes on Normal');
  // Credits that can't pay for tables are never explained in table hours.
  expect(packageExample(12000, 14400, ['CLASS'], prices)).toContain('= 2 sessions of Beginner class');
  expect(packageExample(12000, 14400, ['COACHING'], prices)).toContain('= 1 session of 1-1 coaching');
  expect(packageExample(12000, 14400, [], { tiers: [], classes: [], coaching: [] })).toBe(`${money(12000)} gives 144 credits`);
});
it('names limits, extras and how long it lasts', () => {
  expect([usesText([]), usesText(['TABLE']), usesText(['COACHING', 'CLASS'])]).toEqual(['For tables, classes and 1-1', 'For tables only', 'For classes and 1-1']);
  expect([packageBonus(12000, 14400), packageBonus(100, 100), packageBonus(200, 100)]).toEqual(['20% extra', null, 'Worth less than it costs']);
  expect([validityText(null), validityText(1), validityText(180)]).toEqual(['Never expires', 'Valid for 1 day', 'Valid for 180 days']);
});
it('explains a membership in one sentence', () => {
  expect(passExample({ tierNames: ['Normal'], windows: [{ weekdays: [1, 2, 3, 4, 5], startMinute: 480, endMinute: 720 }], durationDays: 30, maxBookingsPerDay: 2 })).toBe('Normal tables, Mon to Fri, 8 am to 12 pm, for 30 days, up to 2 bookings a day.');
  expect(passExample({ tierNames: ['Normal', 'Premium'], windows: [], durationDays: 1, maxBookingsPerDay: null })).toBe('Normal and Premium tables, any time you are open, for 1 day, as often as they like.');
});
it('says the same opening hours once', () => {
  const day = (weekday: number, endMinute = 1320) => ({ weekday, startMinute: 540, endMinute });
  expect(hoursSummary([1, 2, 3, 4, 5].map(weekday => day(weekday)))).toEqual([{ days: 'Mon to Fri', text: '9 am to 10 pm' }, { days: 'Sat to Sun', text: 'Closed' }]);
  expect(hoursSummary([0, 1, 2, 3, 4, 5, 6].map(weekday => day(weekday, 1440)))).toEqual([{ days: 'Every day', text: '9 am to midnight' }]);
});
