import type { BookingSource } from './types';

/**
 * Links into a club's public booking page that preselect a Class, coach and
 * venue (and optionally a day and start time). The booking page treats every
 * value as a suggestion: anything that is no longer bookable is ignored and
 * the person simply chooses again.
 */
export type BookingPreselection = {
  serviceId?: string;
  instructorId?: string;
  locationId?: string;
  /** Club-local calendar day, YYYY-MM-DD. */
  date?: string;
  /** Exact slot start as an ISO instant. */
  startAt?: string;
  source: BookingSource;
};

const idPattern = /^[A-Za-z0-9_-]{1,200}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function bookingPath(slug: string, values: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) params.set(key, value);
  const query = params.toString();
  return `/book/${encodeURIComponent(slug)}${query ? `?${query}` : ''}`;
}

/** "Book again" from an existing booking: same Class, coach and venue. */
export function rebookHref(slug: string, booking: { serviceId: string; instructorId: string; locationId: string }) {
  return bookingPath(slug, {
    service: booking.serviceId, coach: booking.instructorId, venue: booking.locationId, rebook: '1',
  });
}

/** A specific slot found through availability-first search. */
export function searchResultHref(result: {
  business: { slug: string };
  service: { id: string };
  instructor: { id: string };
  location: { id: string };
  startAt: string;
}, date: string) {
  return bookingPath(result.business.slug, {
    service: result.service.id, coach: result.instructor.id, venue: result.location.id,
    date: datePattern.test(date) ? date : undefined, start: result.startAt, source: 'search',
  });
}

/** Read and validate preselection query parameters; invalid values are dropped. */
export function parseBookingPreselection(params: Pick<URLSearchParams, 'get'>): BookingPreselection {
  const id = (key: string) => {
    const value = params.get(key)?.trim();
    return value && idPattern.test(value) ? value : undefined;
  };
  const date = params.get('date')?.trim();
  const start = params.get('start')?.trim();
  const startValid = !!start && !Number.isNaN(Date.parse(start)) && /\d{4}-\d{2}-\d{2}T/.test(start);
  const rebook = params.get('rebook') === '1';
  const source: BookingSource = rebook ? 'REBOOK' : params.get('source') === 'search' ? 'SEARCH' : 'DIRECT';
  return {
    serviceId: id('service'),
    instructorId: id('coach'),
    locationId: id('venue'),
    date: date && datePattern.test(date) ? date : undefined,
    startAt: startValid ? new Date(start!).toISOString() : undefined,
    source,
  };
}

/** The booking flow's steps, as they appear in the `step` query parameter. */
export const bookingStepNames = ['class', 'place', 'time', 'account', 'review'] as const;

export function bookingStepIndex(value: string | null | undefined) {
  const index = bookingStepNames.indexOf(value as (typeof bookingStepNames)[number]);
  return index < 0 ? null : index;
}

/** Weekly repeats the page offers; anything else in a link is one session. */
export const repeatWeekChoices = [1, 4, 8];
export function parseRepeatWeeks(value: string | null | undefined) {
  const weeks = Number(value);
  return repeatWeekChoices.includes(weeks) ? weeks : 1;
}

/**
 * What the booking page keeps in its address. The type is the privacy rule:
 * notes, addresses, contact details and the chosen player never belong here.
 */
export type BookingSelection = {
  step: number;
  serviceId: string;
  locationId: string;
  instructorId: string;
  date: string;
  startAt: string;
  repeatWeeks: number;
};

/**
 * The page's query string for the current choices. Parameters the flow does
 * not own (a package, a search or re-booking source) are left as they were.
 */
export function bookingSelectionSearch(current: string, selection: BookingSelection) {
  const params = new URLSearchParams(current);
  for (const key of ['service', 'coach', 'venue', 'date', 'start', 'weeks', 'step']) params.delete(key);
  if (selection.serviceId) {
    params.set('service', selection.serviceId);
    if (selection.instructorId) params.set('coach', selection.instructorId);
    if (selection.locationId) params.set('venue', selection.locationId);
    if (selection.instructorId && selection.locationId) {
      if (selection.date) params.set('date', selection.date);
      if (selection.startAt) params.set('start', selection.startAt);
    }
    if (selection.repeatWeeks > 1) params.set('weeks', String(selection.repeatWeeks));
    params.set('step', bookingStepNames[selection.step] ?? bookingStepNames[0]);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** The last step the choices made so far can open, before account details. */
export function furthestBookingStep(selection: Pick<BookingSelection, 'serviceId' | 'locationId' | 'instructorId' | 'startAt'>) {
  if (!selection.serviceId) return 0;
  if (!selection.locationId || !selection.instructorId) return 1;
  return selection.startAt ? 3 : 2;
}

/**
 * Where a freshly opened page starts. Links without a step open on the first
 * open question, at most the time. Review is never reopened directly: the
 * player, notes and address it confirms are not kept in the address.
 */
export function restoredBookingStep(requested: number | null, furthest: number) {
  return Math.min(requested ?? 2, furthest, 3);
}

/**
 * How many history entries back an earlier step sits, given the steps already
 * behind the current entry. Zero means this visit never passed through it.
 */
export function historyDistanceToStep(behind: readonly number[], step: number) {
  const index = behind.lastIndexOf(step);
  return index < 0 ? 0 : behind.length - index;
}
