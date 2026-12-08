import { describe, expect, it } from 'vitest';
import { club } from '../e2e/fixtures/club';
import { coachBookingHref, readCoachBooking } from '../src/lib/booking/coach-booking';

const options = { outlets: club.outlets, timezone: club.timezone };
const params = (href: string) => new URL(href, 'https://courtly.test').searchParams;
/** 7:30 pm on Friday 11 December 2026 in Singapore. */
const startAt = '2026-12-11T11:30:00.000Z';

describe('a coach booking a table to coach a player', () => {
  it('opens the 1-1 form on Coaching with the same outlet, time, length and table', () => {
    const href = coachBookingHref(club.slug, { outletId: 'outlet-bm', startAt, minutes: 90, tableId: 'table-3' }, club.timezone);
    expect(href.startsWith('/coaching?')).toBe(true);
    expect(Object.fromEntries(params(href))).toEqual({ club: club.slug, tab: 'calendar', date: '2026-12-11', outlet: 'outlet-bm', book: '1', start: startAt, minutes: '90', table: 'table-3' });
    expect(readCoachBooking(params(href), options)).toEqual({ kind: 'COACHING', outletId: 'outlet-bm', date: '2026-12-11', minute: 19 * 60 + 30, minutes: 90, tableIds: ['table-3'] });
  });
  it('leaves the table to the form when any table would do or it is gone', () => {
    const any = coachBookingHref(club.slug, { outletId: 'outlet-bm', startAt, minutes: 60, tableId: null }, club.timezone);
    expect(params(any).has('table')).toBe(false);
    expect(readCoachBooking(params(any), options)?.tableIds).toEqual([]);
    expect(readCoachBooking(params(`${any}&table=table-99`), options)?.tableIds).toEqual([]);
  });
  it('asks for nothing unless the address says so, and refuses what does not fit', () => {
    const good = { book: '1', outlet: 'outlet-bm', start: startAt, minutes: '60' };
    expect(readCoachBooking(new URLSearchParams(good), options)).not.toBeNull();
    expect(readCoachBooking(new URLSearchParams({ ...good, book: '' }), options)).toBeNull();
    for (const change of [{ outlet: 'elsewhere' }, { start: 'soon' }, { start: '2026-12-11T11:40:00.000Z' }, { minutes: '45' }, { minutes: '0' }, { minutes: '2000' }, { start: '2300-01-01T00:00:00.000Z' }]) {
      expect(readCoachBooking(new URLSearchParams({ ...good, ...change }), options), JSON.stringify(change)).toBeNull();
    }
  });
});
