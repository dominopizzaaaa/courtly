import type { Booking, ClubMember, Place, Prisma } from '@prisma/client';
import { can } from '../access.js';
import type { CalendarBooking, ClassSession, ManagePlace, MyBooking } from '../contract.js';
import { clubImageUrl } from '../images.js';
import { freeCancelUntil } from './target.js';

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
    include: { user: { select: { id: true, name: true, phone: true } }, orders: { where: { status: { in: ['PENDING', 'PAID'] } }, include: { creditLot: { select: { id: true } } } } },
  },
} satisfies Prisma.BookingInclude;
export type FullBooking = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;
export type FullPlace = FullBooking['places'][number];

const iso = (at: Date | null) => at?.toISOString() ?? null;
export const isWaiting = (place: Pick<Place, 'status' | 'moveToStartAt'>) => place.status === 'REQUESTED' || place.moveToStartAt !== null;
export const kindName = (booking: FullBooking) =>
  booking.kind === 'CLASS' ? booking.classType!.name : booking.kind === 'COACHING' ? booking.coachingType!.name
    : booking.title || (booking.kind === 'BLOCK' ? 'Blocked' : 'Table booking');

/** What a place is worth if it is cancelled with everything returned, in credit
 * cents. Money already handed back through Sales does not count twice. */
export function placeValue(place: FullPlace) {
  if (place.status !== 'CONFIRMED' && place.status !== 'REQUESTED' && !place.lateCancel) return 0;
  if (place.method === 'CREDITS') return place.price;
  const paid = place.userId ? place.orders.find(order => order.status === 'PAID') : undefined;
  return paid ? Math.max(0, place.price - paid.refundedAmount) : 0;
}

/** In time, or not yet agreed to by the coach or club. */
export const comesBack = (booking: FullBooking, place: Pick<Place, 'status'>, now: Date) =>
  place.status !== 'CONFIRMED' || booking.kind === 'BLOCK' || now <= freeCancelUntil(booking.business, booking.kind, booking.startAt);
/** A table booking on one table, or a 1-1 that is not already being moved. */
export const canMove = (booking: FullBooking, place: Place, now: Date) =>
  booking.business.status === 'LIVE' && place.status === 'CONFIRMED' && comesBack(booking, place, now) && booking.startAt > now && !place.moveToStartAt
  && (booking.kind === 'TABLE' ? booking.tables.length === 1 : booking.kind === 'COACHING');

export function myBookingJson(booking: FullBooking, place: FullPlace, now: Date): MyBooking {
  const club = booking.business;
  if (booking.kind === 'BLOCK') throw new Error('A block has no places');
  const canCancel = place.status !== 'CANCELLED' && booking.startAt > now;
  return {
    placeId: place.id, kind: booking.kind, status: place.status,
    club: { slug: club.slug, name: club.name, logoUrl: clubImageUrl(club.images[0]?.id), whatsapp: club.whatsapp, timezone: club.timezone },
    title: kindName(booking), startAt: booking.startAt.toISOString(), endAt: booking.endAt.toISOString(), outlet: booking.outlet,
    tables: booking.tables.map(({ table }) => ({ id: table.id, number: table.number, tierName: table.tier.name })),
    coachName: booking.coachMember?.user.name ?? null, guestName: place.guestName,
    coaching: booking.coachingTypeId && booking.coachMemberId ? { coachingTypeId: booking.coachingTypeId, memberId: booking.coachMemberId } : null,
    method: place.method, price: place.price, holdExpiresAt: iso(place.holdExpiresAt),
    orderId: place.status === 'AWAITING_PAYMENT' ? place.orders.find(order => order.status === 'PENDING')?.id ?? null : null,
    moveToStartAt: iso(place.moveToStartAt), canCancel, canMove: canMove(booking, place, now),
    freeCancelUntil: freeCancelUntil(club, booking.kind, booking.startAt).toISOString(),
    creditsBackNow: canCancel && comesBack(booking, place, now) ? placeValue(place) : 0,
    cancelledBy: place.cancelledBy, cancelReason: place.cancelReason, lateCancel: place.lateCancel, attendance: place.attendance,
  };
}

const managePlaceJson = (place: FullPlace): ManagePlace => ({
  id: place.id, userId: place.userId, name: place.user?.name ?? place.guestName, guestName: place.user ? place.guestName : '', guestAge: place.guestAge,
  phone: place.user?.phone ?? '', status: place.status, method: place.method, price: place.price, attendance: place.attendance,
  holdExpiresAt: iso(place.holdExpiresAt), moveToStartAt: iso(place.moveToStartAt), ...(place.lateCancel ? { lateCancel: true } : {}),
});

/** Who may see who is in a booking: BOOKINGS staff, and the coach teaching it. */
export const seesDetails = (viewer: ClubMember, booking: Pick<Booking, 'coachMemberId'>) => can(viewer, 'BOOKINGS') || booking.coachMemberId === viewer.id;

export function calendarBookingJson(booking: FullBooking, viewer: ClubMember, options: { cancelledPlaces?: boolean } = {}): CalendarBooking {
  const shared = {
    id: booking.id, startAt: booking.startAt.toISOString(), endAt: booking.endAt.toISOString(), outletId: booking.outletId,
    tables: booking.tables.map(({ table }) => ({ id: table.id, number: table.number })), ...(booking.status === 'CANCELLED' ? { cancelled: true } : {}),
  };
  if (!seesDetails(viewer, booking)) {
    return { ...shared, kind: 'BLOCK', title: 'Busy', coach: null, classTypeId: null, coachingTypeId: null, capacity: null, seriesId: null, notes: '', places: [], detailsHidden: true };
  }
  return {
    ...shared, kind: booking.kind, title: kindName(booking),
    coach: booking.coachMember ? { memberId: booking.coachMember.id, name: booking.coachMember.user.name } : null,
    classTypeId: booking.classTypeId, coachingTypeId: booking.coachingTypeId, capacity: booking.capacity, seriesId: booking.seriesId, notes: booking.notes,
    places: booking.places.filter(place => place.status !== 'CANCELLED' || options.cancelledPlaces).map(managePlaceJson), detailsHidden: false,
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
