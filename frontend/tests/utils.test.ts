import { describe, expect, it } from 'vitest';
import { brandStyle } from '../src/lib/brand';
import { addDaysKey, atClubMinute, clockTime, cn, credits, dateKey, duration, initials, money, shortDate, time, timeRange } from '../src/lib/utils';

describe('money and credits', () => {
  it('shows cents only when there are any', () => {
    expect(money(8000)).toBe('S$80');
    expect(money(8050)).toBe('S$80.50');
    expect(credits(14400)).toBe('144 credits');
    expect(credits(1250)).toBe('12.5 credits');
    expect(credits(100)).toBe('1 credit');
  });
});

describe('club time', () => {
  const zone = 'Asia/Singapore';
  it('reads instants on the club’s clock', () => {
    expect(dateKey('2026-12-04T17:00:00Z', zone)).toBe('2026-12-05');
    expect(time('2026-12-04T11:30:00Z', zone)).toBe('7:30 pm');
    expect(shortDate('2026-12-04T17:00:00Z', zone)).toBe('Sat, 5 Dec');
    expect(timeRange('2026-12-04T11:30:00Z', '2026-12-04T12:30:00Z', zone)).toBe('7:30 pm – 8:30 pm');
  });
  it('turns a date and minute back into the same instant', () => {
    expect(atClubMinute('2026-12-04', 19 * 60 + 30, zone).toISOString()).toBe('2026-12-04T11:30:00.000Z');
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('writes minutes the way people say them', () => {
    expect([0, 540, 750, 1170, 1440].map(clockTime)).toEqual(['12 am', '9 am', '12:30 pm', '7:30 pm', '12 am']);
    expect([30, 60, 90].map(duration)).toEqual(['30 min', '1 hour', '1.5 hours']);
  });
});

it('keeps text readable on any club colour', () => {
  expect(brandStyle('#1f5c46')).toMatchObject({ '--brand-ink': '#ffffff' });
  expect(brandStyle('#ffe066')).toMatchObject({ '--brand-ink': '#1c3029' });
  expect(brandStyle('not a colour')).toMatchObject({ '--brand': '#1f5c46' });
});

it('takes initials from the person, not a note after the name', () => {
  expect(initials('Dominic (Coach)')).toBe('D');
  expect(initials('Mary-Jane Tan')).toBe('MT');
  expect(cn('p-2', false, 'p-4')).toBe('p-4');
});
