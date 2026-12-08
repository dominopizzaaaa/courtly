import { describe, expect, it } from 'vitest';
import { prepaidStatusText, tableList, tableShort, waitingPlaces } from '@/components/calendar/shared';
import type { CalendarBooking, ManagePlace } from '@/lib/contract';

const place = (extra: Partial<ManagePlace>): ManagePlace => ({
  id: 'p', userId: 'u', name: 'Pat', guestName: '', guestAge: null, phone: '', status: 'CONFIRMED', method: 'CREDITS',
  price: 1200, attendance: 'UNMARKED', holdExpiresAt: null, moveToStartAt: null, freeCancelUntil: null, ...extra,
});
const booking = (extra: Partial<CalendarBooking>): CalendarBooking => ({
  id: 'b', kind: 'TABLE', startAt: '2026-12-10T10:00:00.000Z', endAt: '2026-12-10T11:00:00.000Z', outletId: 'o', tables: [], title: 'Table booking',
  coach: null, classTypeId: null, coachingTypeId: null, capacity: null, seriesId: null, notes: '', detailsHidden: false, places: [], ...extra,
});

describe('staff calendar words', () => {
  it('name tables by their kind, and keep a short form only for tiny blocks', () => {
    const tables = [{ id: 'b', number: 5, tierName: 'Premium' }, { id: 'a', number: 3, tierName: 'Normal' }];
    expect(tableList(booking({ tables }))).toBe('Normal Table 3 and Premium Table 5');
    expect(tableShort(booking({ tables }))).toBe('Tables 3, 5');
    expect(tableList(booking({ tables: [] }))).toBe('No table');
  });
  it('stop offering an answer to a request whose hold ran out, before any sweep ends it', () => {
    const now = Date.parse('2026-12-09T10:00:00.000Z');
    const live = place({ id: 'live', status: 'REQUESTED', holdExpiresAt: '2026-12-09T11:00:00.000Z' });
    const lapsed = place({ id: 'lapsed', status: 'REQUESTED', holdExpiresAt: '2026-12-09T09:59:59.000Z' });
    const move = place({ id: 'move', moveToStartAt: '2026-12-11T10:00:00.000Z' });
    expect(waitingPlaces(booking({ places: [live, lapsed, move, place({ id: 'plain' })] }), now).map(item => item.id)).toEqual(['live', 'move']);
  });
});

describe('prepaidStatusText', () => {
  const status = { tierName: 'Senior', unit: 'MINUTES' as const, left: 90, largest: 60, need: 60, dates: 1, packages: 2 };
  it('says what the player’s prepaid time holds and what the booking needs', () => {
    expect(prepaidStatusText(status)).toBe('Senior prepaid time: 1.5 hours left in 2 packages, at most 1 hour in one. This needs 1 hour.');
    expect(prepaidStatusText({ ...status, left: 0, largest: 0, packages: 0, dates: 3 })).toBe('No Senior prepaid time left. This needs 1 hour on each of 3 dates.');
    expect(prepaidStatusText({ ...status, unit: 'SESSIONS', left: 1, largest: 1, need: 1, packages: 1 })).toBe('Senior prepaid time: 1 session left. This needs 1 session.');
  });
});
