import type { MyBooking } from '../contract';
import { tableText } from './words';

const stamp = (value: string | number) => new Date(value).toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}/u, '');
const escape = (value: string) => value.replace(/\\/gu, '\\\\').replace(/\r?\n/gu, '\\n').replace(/([,;])/gu, '\\$1');

/** RFC 5545 allows 75 bytes a line. Longer ones continue after a space, and a
 * character is never cut in half. */
function fold(line: string) {
  const encoder = new TextEncoder();
  const lines: string[] = [];
  let current = '';
  let size = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > (lines.length ? 74 : 75)) { lines.push(current); current = ''; size = 0; }
    current += character; size += bytes;
  }
  return [...lines, current].join('\r\n ');
}

/** One booking as a calendar file, made in the browser. */
export function bookingCalendarFile(booking: MyBooking, origin: string, now = Date.now()) {
  const details = [tableText(booking.tables), booking.coachName && `Coach: ${booking.coachName}`, booking.guestName && `For ${booking.guestName}`, `${origin}/bookings/${booking.placeId}`];
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Courtly//Bookings//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${booking.placeId}@courtly`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(booking.startAt)}`, `DTEND:${stamp(booking.endAt)}`,
    `SUMMARY:${escape(`${booking.title}, ${booking.club.name}`)}`, `LOCATION:${escape([booking.outlet.name, booking.outlet.address].filter(Boolean).join(', '))}`,
    `DESCRIPTION:${escape(details.filter(Boolean).join('\n'))}`, `URL:${origin}/bookings/${booking.placeId}`,
    `STATUS:${booking.status === 'CONFIRMED' ? 'CONFIRMED' : 'TENTATIVE'}`, 'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n');
}
