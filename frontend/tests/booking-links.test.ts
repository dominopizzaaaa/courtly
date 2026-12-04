import { describe, expect, it } from 'vitest';
import {
  bookingSelectionSearch, bookingStepIndex, furthestBookingStep, historyDistanceToStep, parseBookingPreselection,
  parseRepeatWeeks, rebookHref, restoredBookingStep, searchResultHref,
} from '../src/lib/booking-links';

describe('booking links', () => {
  it('builds a re-booking link that preselects the same Class, coach and venue', () => {
    expect(rebookHref('elever badminton', { serviceId: 'svc_1', instructorId: 'coach_1', locationId: 'loc_1' }))
      .toBe('/book/elever%20badminton?service=svc_1&coach=coach_1&venue=loc_1&rebook=1');
  });

  it('builds a search-result link with the exact slot and attribution', () => {
    const href = searchResultHref({
      business: { slug: 'club' }, service: { id: 's' }, instructor: { id: 'i' }, location: { id: 'l' },
      startAt: '2026-10-04T01:00:00.000Z',
    }, '2026-10-04');
    expect(href).toBe('/book/club?service=s&coach=i&venue=l&date=2026-10-04&start=2026-10-04T01%3A00%3A00.000Z&source=search');
  });

  it('round-trips through the parser and labels the source', () => {
    const rebook = parseBookingPreselection(new URLSearchParams('service=svc_1&coach=coach_1&venue=loc_1&rebook=1'));
    expect(rebook).toEqual({
      serviceId: 'svc_1', instructorId: 'coach_1', locationId: 'loc_1', date: undefined, startAt: undefined, source: 'REBOOK',
    });
    const search = parseBookingPreselection(new URLSearchParams('service=s&date=2026-10-04&start=2026-10-04T01:00:00.000Z&source=search'));
    expect(search).toMatchObject({ serviceId: 's', date: '2026-10-04', startAt: '2026-10-04T01:00:00.000Z', source: 'SEARCH' });
  });

  it('drops malformed values instead of trusting them', () => {
    const parsed = parseBookingPreselection(new URLSearchParams('service=<script>&coach=&date=04-10-2026&start=tomorrow'));
    expect(parsed).toEqual({
      serviceId: undefined, instructorId: undefined, locationId: undefined, date: undefined, startAt: undefined, source: 'DIRECT',
    });
  });
});

describe('booking choices kept in the page address', () => {
  const selection = {
    step: 3, serviceId: 'svc', instructorId: 'coach', locationId: 'venue', date: '2026-12-10',
    startAt: '2026-12-10T02:00:00.000Z', repeatWeeks: 4,
  };

  it('round-trips the choices and keeps parameters it does not own', () => {
    const search = bookingSelectionSearch('?packageId=pkg&source=search&service=old&step=class', selection);
    const params = new URLSearchParams(search);
    expect(Object.fromEntries(params)).toEqual({
      packageId: 'pkg', source: 'search', service: 'svc', coach: 'coach', venue: 'venue',
      date: '2026-12-10', start: '2026-12-10T02:00:00.000Z', weeks: '4', step: 'account',
    });
    expect(parseBookingPreselection(params)).toEqual({
      serviceId: 'svc', instructorId: 'coach', locationId: 'venue', date: '2026-12-10',
      startAt: '2026-12-10T02:00:00.000Z', source: 'SEARCH',
    });
    expect(bookingSelectionSearch(search, selection)).toBe(search);
  });

  it('writes nothing before a class is chosen and no time before a coach and place are', () => {
    expect(bookingSelectionSearch('', { ...selection, serviceId: '' })).toBe('');
    expect(bookingSelectionSearch('', { ...selection, step: 1, instructorId: '', repeatWeeks: 1 })).toBe('?service=svc&venue=venue&step=place');
  });

  it('reopens no further than the checked choices allow, and never on review', () => {
    expect(furthestBookingStep({ serviceId: '', locationId: 'v', instructorId: 'c', startAt: 't' })).toBe(0);
    expect(furthestBookingStep({ serviceId: 's', locationId: 'v', instructorId: '', startAt: 't' })).toBe(1);
    expect(furthestBookingStep({ serviceId: 's', locationId: 'v', instructorId: 'c', startAt: '' })).toBe(2);
    expect(furthestBookingStep({ serviceId: 's', locationId: 'v', instructorId: 'c', startAt: 't' })).toBe(3);
    expect(restoredBookingStep(null, 3)).toBe(2);
    expect(restoredBookingStep(bookingStepIndex('review'), 3)).toBe(3);
    expect(restoredBookingStep(bookingStepIndex('account'), 1)).toBe(1);
    expect(restoredBookingStep(bookingStepIndex('class'), 3)).toBe(0);
    expect(bookingStepIndex('payment')).toBeNull();
    expect([parseRepeatWeeks('8'), parseRepeatWeeks('52'), parseRepeatWeeks(null)]).toEqual([8, 1, 1]);
  });

  it('finds how far back an earlier step sits', () => {
    expect(historyDistanceToStep([0, 1, 2], 2)).toBe(1);
    expect(historyDistanceToStep([0, 1, 2], 0)).toBe(3);
    expect(historyDistanceToStep([2], 1)).toBe(0);
    expect(historyDistanceToStep([], 0)).toBe(0);
  });
});
