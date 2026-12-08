import type { Booking, ClubMember, Place, Prisma } from '@prisma/client';
import { can } from '../access.js';
import type { CalendarBooking, ClassSession, ManagePlace, MyBooking } from '../contract.js';
import { clubImageUrl } from '../images.js';
import { ANSWER_LEAD, ANSWER_TIME } from './availability.js';
import { freeCancelUntil } from './target.js';
import { bookingRevision } from './review.js';

/** Everything needed to show, cancel, move or announce a booking. */
export const bookingInclude = {
  business: { include: { images: { where: { kind: 'LOGO' }, select: { id: true }, take: 1 } } },
  outlet: { select: { id: true, name: true, address: true, mapsUrl: true } },
  tables: { include: { table: { include: { tier: { select: { name: true } } } } }, orderBy: { table: { number: 'asc' } } },
  classType: { select: { name: true, price: true, requiresApproval: true } },
  coachingType: { select: { name: true, tierId: true } },
  coachMember: { include: { user: { select: { id: true, name: true } } } },
  places: {
    orderBy: { createdAt: 'asc' },
    include: { user: { select: { id: true, name: true, phone: true } }, pass: { select: { maxBookingsPerDay: true } }, orders: { where: { status: { in: ['PENDING', 'PAID'] } }, include: { creditLot: { select: { id: true } } } } },
  },
} satisfies Prisma.BookingInclude;
/** The part of it a calendar shows. A week at a large club is over a thousand
 * bookings, so lists of them load no more than this. */
export const calendarInclude = {
  business: { select: { tableCancelHours: true, classCancelHours: true, coachingCancelHours: true } },
  tables: { include: { table: { select: { id: true, number: true, tier: { select: { name: true } } } } }, orderBy: { table: { number: 'asc' } } },
  classType: { select: { name: true } }, coachingType: { select: { name: true } }, coachMember: { select: { id: true, user: { select: { name: true } } } },
  places: { orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true, phone: true } } } },
} satisfies Prisma.BookingInclude;
type CalendarRow = Prisma.BookingGetPayload<{ include: typeof calendarInclude }>;
export type FullBooking = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;
export type FullPlace = FullBooking['places'][number];

const iso = (at: Date | null) => at?.toISOString() ?? null;
/** An unanswered move never outlives either session's two-hour lead window. */
export function moveAnswerUntil(startAt: Date, place: Pick<Place, 'moveToStartAt' | 'moveRequestedAt'>) {
  return place.moveToStartAt && place.moveRequestedAt ? new Date(Math.min(
    place.moveRequestedAt.getTime() + ANSWER_TIME,
    startAt.getTime() - ANSWER_LEAD,
    place.moveToStartAt.getTime() - ANSWER_LEAD,
  )) : null;
}
/** A move someone asked for that can still be answered. One that ran out stops
 * counting at once, like a hold; the sweep only tells the player and tidies up. */
export const movePending = (booking: Pick<Booking, 'startAt'>, place: Pick<Place, 'moveToStartAt' | 'moveRequestedAt'>, now: Date) => {
  const until = moveAnswerUntil(booking.startAt, place);
  return until !== null && until > now;
};
/** Something the coach or the club can still say yes or no to. */
export const isWaiting = (booking: Pick<Booking, 'startAt'>, place: Pick<Place, 'status' | 'holdExpiresAt' | 'moveToStartAt' | 'moveRequestedAt'>, now: Date) =>
  (place.status === 'REQUESTED' && place.holdExpiresAt !== null && place.holdExpiresAt > now) || movePending(booking, place, now);
export const kindName = (booking: Pick<CalendarRow, 'kind' | 'title' | 'classType' | 'coachingType'>) =>
  booking.kind === 'CLASS' ? booking.classType!.name : booking.kind === 'COACHING' ? (booking.coachingType?.name ?? '1-1 coaching')
    : booking.title || (booking.kind === 'BLOCK' ? 'Blocked' : 'Table booking');

/** In time, or not yet agreed to by the coach or club. */
export const comesBack = (booking: FullBooking, place: Pick<Place, 'status' | 'cancelHours'>, now: Date) =>
  place.status !== 'CONFIRMED' || booking.kind === 'BLOCK' || now <= freeCancelUntil(booking.business, booking.kind, booking.startAt, place.cancelHours);
/** A table booking on one table, or a 1-1 that is not already being moved. */
export const canMove = (booking: FullBooking, place: Place, now: Date) =>
  booking.business.status === 'LIVE' && place.status === 'CONFIRMED' && comesBack(booking, place, now) && booking.startAt > now && !movePending(booking, place, now)
  && (booking.kind === 'TABLE' ? booking.tables.length === 1 : booking.kind === 'COACHING');

/** A hold that has run out: the place is anyone's, also before the sweep ends it. */
const ranOut = (place: Pick<Place, 'status' | 'holdExpiresAt'>, now: Date) => place.status !== 'CANCELLED' && place.holdExpiresAt !== null && place.holdExpiresAt <= now;

/** The part that names a booking, also for a short mention of it. */
type Brief = Parameters<typeof kindName>[0] & Pick<Booking, 'startAt' | 'endAt'> & {
  coachMember: { user: { name: string } } | null; tables: Array<{ table: { id: string; number: number; tier: { name: string } } }>;
};
export const bookingBrief = (booking: Brief, place: Pick<Place, 'id' | 'status' | 'guestName'>) => ({
  placeId: place.id, kind: booking.kind as MyBooking['kind'], status: place.status, title: kindName(booking), startAt: booking.startAt.toISOString(), endAt: booking.endAt.toISOString(),
  tables: booking.tables.map(({ table }) => ({ id: table.id, number: table.number, tierName: table.tier.name })), coachName: booking.coachMember?.user.name ?? null, guestName: place.guestName,
});

/** `worth` is placeValue(), what cancelling in time would give back, and
 * `returned` is placeReturned(), what did come back. */
export function myBookingJson(booking: FullBooking, place: FullPlace, worth: number, returned: { credits: number; money: number }, now: Date): MyBooking {
  const club = booking.business;
  if (booking.kind === 'BLOCK') throw new Error('A block has no places');
  const canCancel = place.status !== 'CANCELLED' && booking.startAt > now;
  return {
    ...bookingBrief(booking, place),
    revision: bookingRevision(booking, place),
    club: { slug: club.slug, name: club.name, logoUrl: clubImageUrl(club.images[0]?.id), whatsapp: club.whatsapp, timezone: club.timezone, live: club.status === 'LIVE' },
    outlet: booking.outlet,
    coaching: booking.kind === 'COACHING' && booking.coachMemberId ? { coachingTypeId: booking.coachingTypeId, memberId: booking.coachMemberId } : null,
    method: place.method, price: place.price, holdExpiresAt: iso(place.holdExpiresAt),
    orderId: place.status === 'AWAITING_PAYMENT' && !ranOut(place, now) ? place.orders.find(order => order.status === 'PENDING')?.id ?? null : null,
    moveToStartAt: movePending(booking, place, now) ? iso(place.moveToStartAt) : null, canCancel, canMove: canMove(booking, place, now),
    freeCancelUntil: freeCancelUntil(club, booking.kind, booking.startAt, place.cancelHours).toISOString(),
    ...(place.method === 'BUNDLE' && {
      ...(place.bundleMinutesUsed !== null && { bundleMinutes: place.bundleMinutesUsed }),
      bundleSessionBack: canCancel && comesBack(booking, place, now), bundleSessionReturned: place.bundleReturned,
    }),
    creditsBackNow: canCancel && comesBack(booking, place, now) ? worth : 0, creditsReturned: returned.credits, moneyReturned: returned.money,
    passDailyLimit: place.method === 'PASS' ? place.pass?.maxBookingsPerDay ?? null : null,
    cancelledBy: place.cancelledBy, cancelReason: place.cancelReason, lateCancel: place.lateCancel, attendance: place.attendance,
  };
}

const managePlaceJson = (booking: CalendarRow, place: CalendarRow['places'][number], now: Date): ManagePlace => ({
  id: place.id, userId: place.userId, name: place.user?.name ?? place.guestName, guestName: place.user ? place.guestName : '', guestAge: place.guestAge,
  phone: place.user?.phone ?? '', status: place.status, method: place.method, price: place.price, attendance: place.attendance,
  holdExpiresAt: iso(place.holdExpiresAt), moveToStartAt: movePending(booking, place, now) ? iso(place.moveToStartAt) : null, ...(place.lateCancel ? { lateCancel: true } : {}),
  freeCancelUntil: booking.kind === 'BLOCK' ? null : freeCancelUntil(booking.business, booking.kind, booking.startAt, place.cancelHours).toISOString(),
});

/** Who may see who is in a booking: BOOKINGS staff, and the coach teaching it. */
export const seesDetails = (viewer: ClubMember, booking: Pick<Booking, 'coachMemberId'>) => can(viewer, 'BOOKINGS') || booking.coachMemberId === viewer.id;

const whenAndWhere = (booking: CalendarRow) => ({
  id: booking.id, startAt: booking.startAt.toISOString(), endAt: booking.endAt.toISOString(), outletId: booking.outletId,
  tables: booking.tables.map(({ table }) => ({ id: table.id, number: table.number, tierName: table.tier.name })), ...(booking.status === 'CANCELLED' ? { cancelled: true } : {}),
});
/** With every detail, for someone already known to be allowed them. */
export const openBookingJson = (booking: CalendarRow, options: { cancelledPlaces?: boolean } = {}): CalendarBooking => ({
  ...whenAndWhere(booking), kind: booking.kind, title: kindName(booking),
  coach: booking.coachMember ? { memberId: booking.coachMember.id, name: booking.coachMember.user.name } : null,
  classTypeId: booking.classTypeId, coachingTypeId: booking.coachingTypeId, capacity: booking.capacity, seriesId: booking.seriesId, notes: booking.notes,
  places: booking.places.filter(place => place.status !== 'CANCELLED' || options.cancelledPlaces).map(place => managePlaceJson(booking, place, new Date())), detailsHidden: false,
});

export function calendarBookingJson(booking: CalendarRow, viewer: ClubMember, options: { cancelledPlaces?: boolean } = {}): CalendarBooking {
  if (!seesDetails(viewer, booking)) {
    return { ...whenAndWhere(booking), kind: 'BLOCK', title: 'Busy', coach: null, classTypeId: null, coachingTypeId: null, capacity: null, seriesId: null, notes: '', places: [], detailsHidden: true };
  }
  return {
    ...openBookingJson(booking, options),
    ...(booking.coachMemberId && can(viewer, 'MONEY') ? { coachPayDue: booking.coachPayDue } : {}),
  };
}

export const classSessionInclude = {
  outlet: { select: { name: true } }, classType: true, tables: { include: { table: { select: { number: true } } } },
  coachMember: { include: { user: { select: { name: true } } } }, places: { select: { userId: true, guestName: true, status: true } },
} satisfies Prisma.BookingInclude;
/** Load `places` filtered by livePlace(), so expired holds are free again. */
export function classSessionJson(session: Prisma.BookingGetPayload<{ include: typeof classSessionInclude }>, viewerId: string | undefined): ClassSession {
  const type = session.classType!;
  const mine = viewerId ? session.places.filter(place => place.userId === viewerId) : [];
  return {
    bookingId: session.id, classTypeId: type.id, startAt: session.startAt.toISOString(), endAt: session.endAt.toISOString(),
    outletId: session.outletId, outletName: session.outlet.name, tableNumbers: session.tables.map(({ table }) => table.number).sort((a, b) => a - b),
    coach: session.coachMember ? { memberId: session.coachMember.id, name: session.coachMember.user.name } : null,
    price: type.price, capacity: session.capacity!, placesLeft: Math.max(0, session.capacity! - session.places.length), requiresApproval: type.requiresApproval,
    myPlaceStatus: mine.find(place => !place.guestName)?.status ?? null, myGuests: mine.flatMap(place => place.guestName || []),
  };
}
