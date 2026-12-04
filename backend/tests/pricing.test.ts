import { describe, expect, it } from 'vitest';
import { atClubMinute, clubWhen, weeksLater } from '../src/club-time.js';
import { coachedTerms, tablePrice } from '../src/pricing.js';
import { passCovers } from '../src/money/passes.js';

const club = { timezone: 'Asia/Singapore' };
const at = (date: string, hour: number, minute = 0) => atClubMinute(club, date, hour * 60 + minute);
const FRIDAY = '2026-12-04';

describe('table price', () => {
  const tier = { hourlyPrice: 1200, peakPrices: [{ weekdays: [1, 2, 3, 4, 5], startMinute: 18 * 60, endMinute: 22 * 60, hourlyPrice: 1800 }] };
  it('is pro rata per half hour', () => {
    expect(tablePrice(club, tier, at(FRIDAY, 10), 60)).toBe(1200);
    expect(tablePrice(club, tier, at(FRIDAY, 10), 90)).toBe(1800);
  });
  it('charges peak only for the half hours inside the window', () => {
    expect(tablePrice(club, tier, at(FRIDAY, 17, 30), 60)).toBe(600 + 900);
    expect(tablePrice(club, tier, at('2026-12-05', 19), 60)).toBe(1200);
  });
  it('rounds once', () => expect(tablePrice(club, { hourlyPrice: 1333, peakPrices: [] }, at(FRIDAY, 10), 90)).toBe(2000));
});

it('uses a coach’s own price and pay where set', () => {
  const type = { price: 8000, coachPay: 5000, coachRates: [{ memberId: 'a', price: 9500, coachPay: null }] };
  expect(coachedTerms(type, 'a')).toEqual({ price: 9500, coachPay: 5000 });
  expect(coachedTerms(type, 'b')).toEqual({ price: 8000, coachPay: 5000 });
  expect(coachedTerms(type, null)).toEqual({ price: 8000, coachPay: 0 });
});

it('covers a booking only when every half hour is inside the pass', () => {
  const pass = {
    tierIds: ['normal'], windows: [{ weekdays: [5], startMinute: 8 * 60, endMinute: 12 * 60 }],
    startsAt: at('2026-12-01', 0), endsAt: at('2026-12-31', 0), cancelledAt: null,
  };
  expect(passCovers(club, pass, { tierId: 'normal', startAt: at(FRIDAY, 11), minutes: 60 })).toBe(true);
  expect(passCovers(club, pass, { tierId: 'normal', startAt: at(FRIDAY, 11), minutes: 90 })).toBe(false);
  expect(passCovers(club, pass, { tierId: 'premium', startAt: at(FRIDAY, 11), minutes: 60 })).toBe(false);
  expect(passCovers(club, pass, { tierId: 'normal', startAt: at('2026-12-07', 9), minutes: 60 })).toBe(false);
});

it('keeps club wall-clock time', () => {
  expect(clubWhen(club, at(FRIDAY, 19, 30))).toBe('Fri 4 Dec, 7:30 pm');
  expect(weeksLater({ timezone: 'Europe/London' }, new Date('2026-10-20T18:00:00Z'), 1).toISOString()).toBe('2026-10-27T19:00:00.000Z');
});
