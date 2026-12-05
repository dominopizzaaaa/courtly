import { createHash } from 'node:crypto';
import type { Place } from '@prisma/client';
import type { FullBooking } from './json.js';

/** A review becomes stale after a schedule or place changes, including a move
 * away and back. No new database version is needed: both rows already have one. */
export function bookingRevision(booking: FullBooking, place: Place) {
  return createHash('sha256').update(JSON.stringify([
    booking.id, booking.updatedAt, booking.startAt, booking.endAt, booking.outletId,
    booking.coachMemberId, booking.tables.map(row => row.tableId).sort(),
    place.id, place.updatedAt, place.status, place.method, place.price, place.moveToStartAt,
  ])).digest('hex');
}
