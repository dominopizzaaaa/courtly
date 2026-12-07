import type { Prisma } from '@prisma/client';
import { freeCancelUntil } from '../bookings/target.js';
import { clubSpan, clubWhen } from '../club-time.js';
import { formatCredits, formatCreditUse, formatMoney, formatWindow, tableName } from '../money/format.js';
import { orderSnapshot } from '../money/orders.js';
import { sealReview, type AcceptedReview } from './compliance.js';

export const checkoutOrderInclude = {
  business: { include: { paymentAccount: true } },
  user: { select: { name: true, email: true } },
  place: { include: { booking: { include: {
    outlet: true, classType: true, coachingType: true, coachMember: { include: { user: { select: { name: true } } } },
    tables: { include: { table: { select: { number: true, tier: { select: { name: true } } } } }, orderBy: { table: { number: 'asc' } } },
  } } } },
} satisfies Prisma.OrderInclude;
export type CheckoutOrder = Prisma.OrderGetPayload<{ include: typeof checkoutOrderInclude }>;

const LEGAL_RIGHTS = 'This doesn’t limit rights you have by law.';
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What the buyer reads and accepts before paying. Built from current rows every
 * time, so a change between showing and paying changes the hash. */
export function reviewForOrder(order: CheckoutOrder, now = new Date()): AcceptedReview {
  const { business } = order;
  const terms = orderSnapshot(order);
  const shared = {
    kind: order.kind, business, purchaser: { name: order.user!.name, email: order.user!.email }, amount: order.amount, currency: order.currency,
  };
  const limit = terms.kind === 'PACKAGE' ? formatCreditUse(terms.usableFor) : '';
  if (terms.kind === 'PACKAGE') return sealReview({
    ...shared,
    item: { name: limit ? terms.name : 'Credit top-up', details: [
      `${formatCredits(terms.credits)} to use at ${business.name}`,
      ...(limit ? [limit] : []),
      terms.validityDays === null ? 'The credits don’t expire' : `The credits last ${plural(terms.validityDays, 'day')} from when you pay`,
    ] },
    cancellationSummary: `Credits only work at ${business.name} and aren’t refunded automatically. If you want your money back, ask the club: it decides refunds and pays them. ${LEGAL_RIGHTS}`,
  });
  if (terms.kind === 'PASS') return sealReview({
    ...shared,
    item: { name: terms.name, details: [
      `Covers ${terms.tierNames.join(', ') || 'chosen'} tables at ${business.name}`,
      ...(terms.windows.length ? terms.windows.map(formatWindow) : ['Any opening time']),
      ...(terms.maxBookingsPerDay === null ? [] : [`Up to ${plural(terms.maxBookingsPerDay, 'booking')} a day`]),
      `Lasts ${plural(terms.durationDays, 'day')}. It doesn’t renew by itself`,
    ] },
    cancellationSummary: `A membership isn’t refunded automatically. If you want your money back, ask the club: it decides refunds and pays them. ${LEGAL_RIGHTS}`,
  });
  const place = order.place!;
  const { booking } = place;
  if (booking.kind === 'BLOCK') throw new Error('A block has no places');
  const freeUntil = freeCancelUntil(business, booking.kind, booking.startAt, place.cancelHours);
  return sealReview({
    ...shared,
    item: { name: order.description, details: [
      clubSpan(business, booking.startAt, booking.endAt),
      ...booking.tables.map(({ table }) => tableName(table)),
      [booking.outlet.name, booking.outlet.address].filter(Boolean).join(', '),
      ...(booking.coachMember ? [`Coach: ${booking.coachMember.user.name}`] : []),
      ...(place.guestName ? [`For ${place.guestName}`] : []),
      // The booking's own name already says some of this.
    ].filter(line => !order.description.includes(line)) },
    cancellationSummary: `${freeUntil > now
      ? `Cancel by ${clubWhen(business, freeUntil)} and your ${formatMoney(order.amount, order.currency)} becomes credits at ${business.name} that don’t expire. After that nothing is returned.`
      : 'It’s too late to cancel this for free, so nothing is returned if you change your mind.'} If the club cancels, you get everything back. ${LEGAL_RIGHTS}`,
  });
}
