import type { Prisma } from '@prisma/client';
import { clubSpan, clubWhen } from '../club-time.js';
import { formatCredits, formatDuration, tableName, tablesName } from '../money/format.js';
import { notify, teamWith, type Notice } from '../notify.js';
import { kindName, type FullBooking, type FullPlace } from './json.js';
import { freeCancelUntil } from './target.js';

type Tx = Prisma.TransactionClient;

/**
 * What people are told about bookings, in one place so the wording stays alike.
 * `key` names one fact about one place or booking; `at` is added when the same
 * thing can happen twice, such as two moves.
 */
export const tableNames = (booking: FullBooking) => tablesName(booking.tables.map(({ table }) => table));
/** "Normal Table 3", "Beginner class", "1-1 coaching with Chen Coach". */
export const bookingName = (booking: FullBooking) => booking.kind === 'TABLE' ? tableNames(booking)
  : booking.kind === 'COACHING' ? `${kindName(booking)} with ${booking.coachMember!.user.name}` : kindName(booking);
export const bookingWhen = (booking: FullBooking) => clubWhen(booking.business, booking.startAt);
export const playerName = (place: FullPlace) => place.guestName ? (place.user ? `${place.guestName} (booked by ${place.user.name})` : place.guestName) : place.user!.name;
const where = (booking: FullBooking) => `${clubSpan(booking.business, booking.startAt, booking.endAt)} at ${booking.business.name}, ${booking.outlet.name}${booking.kind === 'TABLE' || !booking.tables.length ? '' : `, ${tableNames(booking)}`}`;
const because = (reason: string) => (reason ? ` Reason: ${reason}${/[.!?]$/u.test(reason) ? '' : '.'}` : '');

type News = Pick<Notice, 'type' | 'title' | 'body' | 'email' | 'onlyWhile'>;
const toPlayer = async (tx: Tx, booking: FullBooking, place: FullPlace, news: News) => {
  if (!place.userId) return;
  await notify(tx, [place.userId], {
    ...news, businessId: booking.businessId, bookingId: booking.id, href: `/bookings/${place.id}`, email: news.email && { essential: true, actionLabel: 'See booking', ...news.email },
  });
};
const toTeam = (tx: Tx, booking: FullBooking, userIds: Iterable<string>, news: News) => notify(tx, userIds, {
  ...news, businessId: booking.businessId, bookingId: booking.id, href: `/manage/${booking.business.slug}/calendar?booking=${booking.id}`,
  email: news.email && { actionLabel: 'Open calendar', ...news.email },
});
const coachOf = (booking: FullBooking, actorId: string | null) => (booking.coachUserId && booking.coachUserId !== actorId ? [booking.coachUserId] : []);

/** ", and 3 more weekly dates": several dates make one message. */
const andLater = (more: number, what: string) => (more ? `, and ${more} ${what}${more === 1 ? '' : 's'}` : '');

/** What someone wants to find again in the email: the way there, and the last
 * moment to change their mind. */
function toKnow(booking: FullBooking, place: FullPlace) {
  if (booking.kind === 'BLOCK') return '';
  const until = freeCancelUntil(booking.business, booking.kind, booking.startAt, place.cancelHours);
  return `${booking.outlet.address ? ` ${booking.outlet.address}.` : ''}${until > new Date() ? ` Free to cancel until ${clubWhen(booking.business, until)}.` : ''}`;
}

/** "Paid with 1 hour 30 minutes of your Senior prepaid hours.": a coach or the desk
 * may spend them for the player, who should not be surprised to find them gone. */
async function paidWith(tx: Tx, place: FullPlace, moreDates: number) {
  if (place.method !== 'BUNDLE' || !place.bundlePurchaseId) return '';
  const purchase = await tx.coachingBundlePurchase.findUnique({ where: { id: place.bundlePurchaseId }, select: { tier: { select: { name: true } } } });
  const tier = purchase ? `${purchase.tier.name} ` : '';
  const each = moreDates ? ' for each date' : '';
  return place.bundleMinutesUsed !== null
    ? ` Paid with ${formatDuration(place.bundleMinutesUsed)} of your ${tier}prepaid hours${each}.`
    : ` Paid with one session of your ${tier}coaching bundle${each}.`;
}

/** The place is booked: by the player, by staff, after payment or after a yes. */
export const tellConfirmed = async (tx: Tx, booking: FullBooking, place: FullPlace, moreDates = 0) => toPlayer(tx, booking, place, {
  type: 'BOOKING_CONFIRMED', title: `Booked: ${bookingName(booking)}`,
  body: `${where(booking)}${andLater(moreDates, 'more weekly date')}.${place.guestName ? ` For ${place.guestName}.` : ''}${await paidWith(tx, place, moreDates)}${toKnow(booking, place)}`,
  email: { key: `confirmed:${place.id}` }, onlyWhile: { placeId: place.id, status: ['CONFIRMED'], startAt: booking.startAt.toISOString() },
});
export const tellCoachConfirmed = (tx: Tx, booking: FullBooking, place: FullPlace) => toTeam(tx, booking, coachOf(booking, null), {
  type: 'BOOKING_CONFIRMED', title: `${playerName(place)} has paid`, body: `${kindName(booking)}, ${where(booking)}, is confirmed.`, email: { key: `coach-confirmed:${place.id}` },
});
/** A player booked a 1-1 after checking with the coach, so the coach only needs to
 * know (owner decision, 2026-12-08). Sent once it is booked: at once with credits
 * or a bundle, after payment by card. */
export const tellCoachBooked = (tx: Tx, booking: FullBooking, place: FullPlace) => toTeam(tx, booking, coachOf(booking, place.userId), {
  type: 'BOOKING_CONFIRMED', title: `${playerName(place)} booked ${kindName(booking)} with you`, body: `${where(booking)}.`,
  email: { key: `coach-booked:${place.id}` }, onlyWhile: { placeId: place.id, status: ['CONFIRMED'], startAt: booking.startAt.toISOString() },
});
/** Whether the coach or the desk said yes to this booking as a request. Only
 * requests made before 2026-12-08 were, and their coach already knows of them. */
export const wasAccepted = async (tx: Tx, booking: FullBooking) =>
  Boolean(await tx.businessAuditEvent.findFirst({ where: { businessId: booking.businessId, action: 'BOOKING_ACCEPTED', resourceType: 'Booking', resourceId: booking.id }, select: { id: true } }));

/** Someone has to say yes: the booking desk for a class that asks for it. (A 1-1
 * asked its coach until 2026-12-08; nothing new does.) */
export async function tellRequested(tx: Tx, booking: FullBooking, place: FullPlace) {
  const desk = await teamWith(tx, booking.businessId, 'BOOKINGS', place.userId);
  const coach = coachOf(booking, place.userId);
  const news: News = {
    type: 'REQUEST_RECEIVED', title: `${playerName(place)} asked for ${kindName(booking)}`, body: `${where(booking)}. Please accept or decline by ${clubWhen(booking.business, place.holdExpiresAt!)}.`,
    email: { key: `request:${place.id}`, actionNeeded: true, actionLabel: 'Answer' }, onlyWhile: { placeId: place.id, status: ['REQUESTED'] },
  };
  const mustAct = booking.kind === 'COACHING' ? coach : desk;
  await toTeam(tx, booking, mustAct, news);
  await toTeam(tx, booking, [...desk, ...coach].filter(id => !mustAct.includes(id)), { ...news, email: null });
}
export const tellAccepted = (tx: Tx, booking: FullBooking, place: FullPlace) => place.status === 'AWAITING_PAYMENT'
  ? toPlayer(tx, booking, place, {
    type: 'PAYMENT_NEEDED', title: `Accepted. Please pay to keep ${bookingName(booking)}`, body: `${where(booking)}. Pay by ${clubWhen(booking.business, place.holdExpiresAt!)} or the place is released.`,
    email: { key: `pay:${place.id}`, actionNeeded: true, actionLabel: 'Pay now' }, onlyWhile: { placeId: place.id, status: ['AWAITING_PAYMENT'] },
  })
  : toPlayer(tx, booking, place, {
    type: 'REQUEST_ACCEPTED', title: `Accepted: ${bookingName(booking)}`, body: `${where(booking)}. See you there.${toKnow(booking, place)}`,
    email: { key: `confirmed:${place.id}` }, onlyWhile: { placeId: place.id, status: ['CONFIRMED'], startAt: booking.startAt.toISOString() },
  });

const backText = (returned: number, place: FullPlace) => place.bundleReturned ? (place.bundleMinutesUsed ? ' Your coaching time is back in your bundle.' : ' One session is back in your coaching bundle.') : returned ? ` ${formatCredits(returned)} ${returned === 100 ? 'is' : 'are'} back in your balance.` : '';
export const tellDeclined = (tx: Tx, booking: FullBooking, place: FullPlace, reason: string, returned: number) => toPlayer(tx, booking, place, {
  type: 'REQUEST_DECLINED', title: `Declined: ${bookingName(booking)}`, body: `${where(booking)}.${because(reason)}${backText(returned, place)}`, email: { key: `declined:${place.id}` },
});
export const tellRequestExpired = (tx: Tx, booking: FullBooking, place: FullPlace, returned: number) => toPlayer(tx, booking, place, {
  type: 'REQUEST_EXPIRED', title: `No answer in time: ${bookingName(booking)}`, body: `${where(booking)} was not confirmed, so your request has ended.${backText(returned, place)}`, email: { key: `expired:${place.id}` },
});
/** Leaving a table checkout unfinished is not worth an email. */
export async function tellUnpaid(tx: Tx, booking: FullBooking, place: FullPlace) {
  await toPlayer(tx, booking, place, {
    type: 'BOOKING_CANCELLED', title: `Released: ${bookingName(booking)}`, body: `${where(booking)} was not paid for in time.`, email: booking.kind === 'COACHING' ? { key: `unpaid:${place.id}` } : null,
  });
  // A 1-1 paid by card reaches its coach only once paid, unless the coach accepted it as a request.
  if (booking.kind === 'COACHING' && await wasAccepted(tx, booking)) await toTeam(tx, booking, coachOf(booking, null), {
    type: 'BOOKING_CANCELLED', title: `${playerName(place)} did not pay in time`, body: `${kindName(booking)}, ${where(booking)}, is released.`, email: { key: `coach-unpaid:${place.id}` },
  });
}

export const tellCancelledByClub = (tx: Tx, booking: FullBooking, place: FullPlace, reason: string, returned: number, moreDates = 0) => toPlayer(tx, booking, place, {
  type: 'BOOKING_CANCELLED', title: `Cancelled: ${bookingName(booking)}`, body: `The club cancelled ${where(booking)}${andLater(moreDates, 'later date')}.${because(reason)}${backText(returned, place)}`, email: { key: `cancelled:${place.id}` },
});
/** Only their own place: the class itself goes on. */
export const tellTakenOut = (tx: Tx, booking: FullBooking, place: FullPlace, reason: string, returned: number) => toPlayer(tx, booking, place, {
  type: 'BOOKING_CANCELLED', title: `Cancelled: ${bookingName(booking)}`, email: { key: `cancelled:${place.id}` },
  body: `The club cancelled ${place.guestName ? `the place for ${place.guestName}` : 'your place'}: ${where(booking)}.${because(reason)}${backText(returned, place)}`,
});
/** They asked staff to cancel. Says what their booking page says. */
export const tellCancelledAsAsked = (tx: Tx, booking: FullBooking, place: FullPlace, reason: string, { returned, late }: { returned: number; late: boolean }) => toPlayer(tx, booking, place, {
  type: 'BOOKING_CANCELLED', title: `Cancelled: ${bookingName(booking)}`, email: { key: `cancelled:${place.id}` },
  body: `Cancelled at your request: ${where(booking)}.${because(reason)}${late ? ' It was after the free cancellation time, so nothing came back.' : backText(returned, place)}`,
});
export const tellGivenBack = (tx: Tx, booking: FullBooking, place: FullPlace, returned: number) => toPlayer(tx, booking, place, {
  type: 'CREDITS_ADDED', title: `${place.bundleReturned ? 'Session' : 'Credits'} returned: ${bookingName(booking)}`, body: `The club gave back your cancelled booking, ${where(booking)}.${backText(returned, place)}`, email: { key: `given-back:${place.id}` },
});
export const tellCoachPlayerLeft = (tx: Tx, booking: FullBooking, place: FullPlace, late: boolean) => toTeam(tx, booking, coachOf(booking, null), {
  type: 'BOOKING_CANCELLED', title: `${playerName(place)} cancelled`, body: `${kindName(booking)}, ${where(booking)}.${late ? ' It was a late cancellation.' : ''}`, email: { key: `coach-cancelled:${place.id}` },
});

/** The desk sees every free table in Courtly; an email only helps when there is
 * little time left to fill it. */
export async function tellDeskPlayerLeft(tx: Tx, booking: FullBooking, place: FullPlace, late: boolean, now: Date) {
  const desk = (await teamWith(tx, booking.businessId, 'BOOKINGS', place.userId)).filter(id => id !== booking.coachUserId);
  const soon = booking.startAt.getTime() - now.getTime() < 24 * 3_600_000;
  await toTeam(tx, booking, desk, {
    type: 'BOOKING_CANCELLED', title: `${playerName(place)} cancelled ${bookingName(booking)}`, body: `${where(booking)}.${late ? ' It was a late cancellation.' : ''}`,
    email: soon ? { key: `desk-cancelled:${place.id}` } : null,
  });
}

/** `prepaidMinutes`: what a new length took from their prepaid hours, below 0 what came back. */
const hoursText = (minutes: number) => minutes > 0 ? ` ${formatDuration(minutes)} more came from your prepaid hours.`
  : minutes < 0 ? ` ${formatDuration(-minutes)} went back to your prepaid hours.` : '';
export const tellMoved = (tx: Tx, booking: FullBooking, place: FullPlace, from: Date, at: Date, moreDates = 0, prepaidMinutes = 0) => toPlayer(tx, booking, place, {
  type: 'BOOKING_MOVED', title: `Moved: ${bookingName(booking)}`, body: `Now ${where(booking)}. It was ${clubWhen(booking.business, from)}.${moreDates ? ` ${moreDates} later ${moreDates === 1 ? 'date' : 'dates'} moved too.` : ''}${hoursText(prepaidMinutes)}`,
  email: { key: `moved:${place.id}:${at.getTime()}` }, onlyWhile: { placeId: place.id, status: ['REQUESTED', 'AWAITING_PAYMENT', 'CONFIRMED'], startAt: booking.startAt.toISOString() },
});
/** Only moves asked for before 2026-12-08 can still be refused or lapse. */
export const tellMoveRefused = (tx: Tx, booking: FullBooking, place: FullPlace, asked: Date, reason: string, at: Date, expired = false) => toPlayer(tx, booking, place, {
  type: expired ? 'REQUEST_EXPIRED' : 'REQUEST_DECLINED', title: `Not moved: ${bookingName(booking)}`,
  body: `${clubWhen(booking.business, asked)} was ${expired ? 'not answered in time' : 'declined'}, so it stays ${where(booking)}.${because(reason)}`, email: { key: `move-refused:${place.id}:${at.getTime()}` },
});

/** The coach's side of what staff arranged. */
export const tellCoachAssigned = (tx: Tx, booking: FullBooking, count: number, actorId: string | null, at: Date) => toTeam(tx, booking, coachOf(booking, actorId), {
  type: 'COACH_ASSIGNED', title: `You are coaching ${kindName(booking)}`, body: `${where(booking)}${andLater(count - 1, 'more week')}.`, email: { key: `assigned:${booking.id}:${at.getTime()}` },
});
export const tellCoachMoved = (tx: Tx, booking: FullBooking, from: Date, count: number, actorId: string | null, at: Date) => toTeam(tx, booking, coachOf(booking, actorId), {
  type: 'BOOKING_MOVED', title: `Moved: ${kindName(booking)}`, body: `Now ${where(booking)}. It was ${clubWhen(booking.business, from)}.${count > 1 ? ` ${count - 1} later ${count === 2 ? 'date' : 'dates'} moved too.` : ''}`, email: { key: `coach-moved:${booking.id}:${at.getTime()}` },
});
export const tellCoachCancelled = (tx: Tx, booking: FullBooking, count: number, coachUserId: string, reason: string, at: Date) => toTeam(tx, booking, [coachUserId], {
  type: 'BOOKING_CANCELLED', title: `You are no longer coaching ${kindName(booking)}`, body: `${where(booking)}${andLater(count - 1, 'later date')}.${because(reason)}`, email: { key: `unassigned:${booking.id}:${at.getTime()}` },
});

/** One reminder per person, which still goes while any of their places there does. */
export const tellReminder = (tx: Tx, booking: FullBooking, place: FullPlace, theirPlaceIds: string[] = [place.id]) => toPlayer(tx, booking, place, {
  type: 'BOOKING_REMINDER', title: `Coming up: ${bookingName(booking)}`, body: `${where(booking)}.${booking.outlet.address ? ` ${booking.outlet.address}.` : ''}`,
  email: { key: reminderKey(booking), category: 'REMINDER' }, onlyWhile: { placeId: place.id, placeIds: theirPlaceIds, status: ['CONFIRMED'], startAt: booking.startAt.toISOString() },
});
export const tellCoachReminder = (tx: Tx, booking: FullBooking, places: FullPlace[]) => toTeam(tx, booking, coachOf(booking, null), {
  type: 'BOOKING_REMINDER', title: `Coming up: you are coaching ${kindName(booking)}`, body: `${where(booking)}, with ${places.length === 1 ? playerName(places[0]!) : `${places.length} players`}.`,
  // The coach goes while the session still runs then, whoever of its players leaves.
  email: { key: `coach-${reminderKey(booking)}`, category: 'REMINDER' }, onlyWhile: { bookingId: booking.id, startAt: booking.startAt.toISOString(), ...(booking.coachUserId ? { coachUserId: booking.coachUserId } : {}) },
});
export const reminderKey = (booking: FullBooking) => `reminder:${booking.id}:${booking.startAt.toISOString()}`;
