import type { ClubSite, CreditUse, MyBooking, PackageOffer, PassSummary, Quote } from '../contract';
import type { Tone } from '@/components/ui/surface';
import { windowText } from '../money-text';
import { credits, duration, money, shortDate, time } from '../utils';

/** The words for a booking's state and for what cancelling gives back. Pages
 * show these sentences and never a status code. */

export const moment = (at: string, timezone: string) => `${shortDate(at, timezone)}, ${time(at, timezone)}`;
const ended = (booking: Pick<MyBooking, 'endAt'>, now: number) => Date.parse(booking.endAt) <= now;

export function bookingStatus(booking: MyBooking, now = Date.now()): { label: string; tone: Tone; detail: string | null } {
  const zone = booking.club.timezone;
  if (booking.status === 'CANCELLED') return { label: 'Cancelled', tone: 'neutral', detail: cancelledText(booking) };
  if (booking.status === 'REQUESTED') {
    const who = booking.kind === 'COACHING' ? booking.coachName ?? 'the coach' : 'the club';
    return {
      label: booking.kind === 'COACHING' ? 'Waiting for the coach' : 'Waiting for the club', tone: 'warning',
      detail: `${who[0]!.toUpperCase()}${who.slice(1)} has to say yes${booking.holdExpiresAt ? ` by ${moment(booking.holdExpiresAt, zone)}` : ''}. ${booking.method === 'CARD' ? 'You pay after that.' : 'If not, you get everything back.'}`,
    };
  }
  if (booking.status === 'AWAITING_PAYMENT') return {
    label: 'Not paid yet', tone: 'danger', detail: booking.holdExpiresAt ? `Pay by ${moment(booking.holdExpiresAt, zone)} to keep your place.` : 'Pay to keep your place.',
  };
  if (booking.moveToStartAt) return { label: 'Move requested', tone: 'warning', detail: `You asked to move to ${moment(booking.moveToStartAt, zone)}. Your place at the current time stays until ${booking.coachName ?? 'the coach'} says yes.` };
  if (ended(booking, now)) return booking.attendance === 'ABSENT' ? { label: 'Missed', tone: 'neutral', detail: null } : { label: 'Finished', tone: 'neutral', detail: null };
  return { label: 'Booked', tone: 'success', detail: null };
}

/** Who ended it, why, and where the credits went. */
function cancelledText(booking: MyBooking) {
  const reason = booking.cancelReason.trim().replace(/[.!?]$/u, '');
  const back = booking.lateCancel ? 'It was after the free cancellation time, so nothing came back.'
    : booking.method === 'CREDITS' && booking.price > 0 ? `${credits(booking.price)} came back to your balance.` : null;
  // Staff can also cancel for someone who called, and then they give a reason.
  const who = booking.cancelledBy === 'SYSTEM' ? `${reason || 'It ran out of time'}, so it was released.`
    : [booking.cancelledBy === 'CLUB' ? 'Cancelled by the club.' : !reason && 'You cancelled this.', reason && `Reason: ${reason}.`].filter(Boolean).join(' ');
  return [who, back].filter(Boolean).join(' ');
}

/** What a table is called everywhere: "Normal Table 4". */
export const tableName = (table: { number: number }, tierName?: string | null) =>
  !tierName ? `Table ${table.number}` : /\btable$/iu.test(tierName.trim()) ? `${tierName.trim()} ${table.number}` : `${tierName.trim()} Table ${table.number}`;
/** What a kind of booking is called in "credits you can use for …". */
export const creditUseWords: Record<CreditUse, string> = { TABLE: 'tables', CLASS: 'classes', COACHING: '1-1 coaching' };
/** Packages whose credits pay for this kind of booking. */
export const packagesFor = (packages: PackageOffer[], use: CreditUse) => packages.filter(item => !item.usableFor.length || item.usableFor.includes(use));

/** "Premium Table 3", "Tables 1 and 2", or nothing yet. */
export function tableText(tables: MyBooking['tables']) {
  if (!tables.length) return null;
  if (tables.length === 1) return tableName(tables[0]!, tables[0]!.tierName);
  return `Tables ${new Intl.ListFormat('en-SG').format(tables.map(table => String(table.number)))}`;
}

export function paidText(booking: Pick<MyBooking, 'method' | 'price' | 'status'>, currency = 'SGD') {
  if (booking.method === 'PASS') return 'Covered by your membership';
  if (booking.method === 'FREE') return 'Free';
  if (booking.method === 'CREDITS') return credits(booking.price);
  if (booking.method === 'COUNTER') return `${money(booking.price, currency)}, paid at the club`;
  return `${money(booking.price, currency)}${booking.status === 'CONFIRMED' ? ', paid online' : ''}`;
}

/** Exactly what cancelling now gives back, said before the person confirms. */
export function cancelOutcome(booking: MyBooking, now = Date.now()): { losesMoney: boolean; text: string } {
  if (booking.status === 'AWAITING_PAYMENT' || (booking.status === 'REQUESTED' && booking.method === 'CARD')) return { losesMoney: false, text: 'You haven’t paid, so there is nothing to give back. Your place is released.' };
  if (booking.creditsBackNow > 0) return {
    losesMoney: booking.creditsBackNow < booking.price,
    text: booking.method === 'CREDITS' ? `You get ${credits(booking.creditsBackNow)} back at ${booking.club.name}.`
      : `You get ${credits(booking.creditsBackNow)} at ${booking.club.name}, which don’t expire. The money does not go back to your card.`,
  };
  if (booking.method === 'PASS') return { losesMoney: false, text: 'Nothing was charged for this booking. Your table is released.' };
  if (booking.method === 'FREE' || booking.price === 0) return { losesMoney: false, text: 'This booking was free. Your place is released.' };
  const deadline = Date.parse(booking.freeCancelUntil);
  return {
    losesMoney: true,
    text: `${deadline <= now ? `Free cancellation ended ${moment(booking.freeCancelUntil, booking.club.timezone)}. ` : ''}You get nothing back: ${booking.method === 'CREDITS' ? `the ${credits(booking.price)} you paid are` : `the ${money(booking.price)} you paid is`} not returned.`,
  };
}

/** The free-cancellation promise on the confirm step. */
export function freeCancelText(until: string, timezone: string, now = Date.now()) {
  return Date.parse(until) > now
    ? `Free to cancel until ${moment(until, timezone)}. After that you get nothing back.`
    : 'It’s too close to the start to cancel for free. If you cancel, you get nothing back.';
}
export function approvalText(needs: NonNullable<Quote['needsApproval']>, coachName: string | null, method: 'CREDITS' | 'CARD' | 'PASS' | null) {
  const who = needs === 'COACH' ? coachName ?? 'The coach' : 'The club';
  const held = needs === 'COACH' ? 'The time and a table are held for you while you wait.' : 'Your place is held while you wait.';
  const ending = needs === 'COACH' ? ' A request nobody answers ends after 24 hours, or 2 hours before the start if that is sooner.' : '';
  return `${who} has to say yes first. ${held}${ending} ${method === 'CARD' ? 'You pay only after a yes.' : 'If the answer is no, you get everything back.'}`;
}

/** Why a membership someone has isn't offered for this table. */
export const passNotCovering = (pass: PassSummary, tiers: ClubSite['tiers']) =>
  `Your ${pass.name} doesn’t cover this booking. It works for ${[
    `${tiers.filter(tier => pass.tierIds.includes(tier.id)).map(tier => tier.name).join(' and ') || 'chosen'} tables`,
    ...(pass.windows.length ? pass.windows.map(windowText) : ['any opening time']), ...(pass.maxBookingsPerDay ? [`up to ${pass.maxBookingsPerDay} a day`] : []),
  ].join(', ')}.`;

/** What moving a paid booking does to someone's credits. */
export function moveDifference(booking: Pick<MyBooking, 'method' | 'price'>, newPrice: number) {
  if (booking.method === 'PASS' || booking.method === 'FREE') return 'Moving costs nothing.';
  const difference = newPrice - booking.price;
  if (!difference) return 'The price is the same.';
  return difference > 0 ? `The new time costs ${credits(difference)} more, taken from your credits.` : `The new time costs less. You get ${credits(-difference)} back.`;
}

/** Why this booking can't move there, when the quote already says so. */
export function moveProblem(booking: Pick<MyBooking, 'method' | 'price'>, quote: Pick<Quote, 'price' | 'methods'>) {
  if (booking.method === 'PASS') return quote.methods.some(method => method.method === 'PASS') ? null : 'Your membership doesn’t cover that time or table. Pick another, or cancel and book again.';
  if (booking.method === 'FREE') return null;
  const balance = quote.methods.find(method => method.method === 'CREDITS')?.balance ?? 0;
  const extra = quote.price - booking.price;
  return extra > balance ? `The new time costs ${credits(extra)} more, and you have ${credits(balance)} for tables. Buy more, or pick a time that costs less.` : null;
}

/** "4 min left", for a place that is held. */
export function timeLeft(until: string, now: number) {
  const seconds = Math.max(0, Math.round((Date.parse(until) - now) / 1000));
  if (seconds >= 2 * 3600) return `${Math.floor(seconds / 3600)} hours left`;
  if (seconds >= 3600) return `1 hour ${Math.floor((seconds - 3600) / 60)} min left`;
  return seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left` : `${seconds} seconds left`;
}
export const sessionLength = (startAt: string, endAt: string) => duration(Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60_000));
