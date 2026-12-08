import type { CancelBookingInput, ClubSite, MyBooking, Quote } from '../contract';
import type { Tone } from '@/components/ui/surface';
import { windowText } from '../money-text';
import { credits, duration, money, shortDate, time } from '../utils';

/** The words for a booking's state and for what cancelling gives back. Pages
 * show these sentences and never a status code. */

export const moment = (at: string, timezone: string) => `${shortDate(at, timezone)}, ${time(at, timezone)}`;
const ended = (booking: Pick<MyBooking, 'endAt'>, now: number) => Date.parse(booking.endAt) <= now;
/** The time to pay or to answer is over. The place is anyone's from that moment,
 * although it is only tidied up a little later. */
export const holdEnded = (booking: Pick<MyBooking, 'status' | 'holdExpiresAt'>, now: number) =>
  (booking.status === 'AWAITING_PAYMENT' || booking.status === 'REQUESTED') && booking.holdExpiresAt !== null && Date.parse(booking.holdExpiresAt) <= now;

export function bookingStatus(booking: MyBooking, now = Date.now()): { label: string; tone: Tone; detail: string | null } {
  const zone = booking.club.timezone;
  if (booking.status === 'CANCELLED') return { label: 'Cancelled', tone: 'neutral', detail: cancelledText(booking) };
  if (holdEnded(booking, now)) return booking.status === 'REQUESTED'
    ? { label: 'Not answered in time', tone: 'neutral', detail: `Nobody answered in time, so this request has ended.${booking.method === 'BUNDLE' ? ' The session goes back to your bundle.' : booking.method === 'CREDITS' ? ' Your credits come back by themselves.' : ''}` }
    : { label: 'Not paid in time', tone: 'neutral', detail: 'The time to pay ran out, so this place is no longer held for you. If you did pay, you get the place or all of your money back.' };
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

const dailyBookings = (limit: number) => limit === 1 ? 'your one membership booking' : `one of your ${limit} membership bookings`;
/** What someone got back for a booking that was cancelled: the amounts
 * themselves, however it was paid and whenever they came back. */
export function cameBackText(booking: Pick<MyBooking, 'method' | 'price' | 'lateCancel' | 'creditsReturned' | 'moneyReturned' | 'passDailyLimit' | 'bundleSessionReturned' | 'bundleMinutes'>, currency = 'SGD') {
  const late = 'It was after the free cancellation time, so';
  if (booking.method === 'BUNDLE' && booking.bundleMinutes !== undefined) return booking.bundleSessionReturned ? `${duration(booking.bundleMinutes)} came back to your bundle.` : booking.lateCancel ? `${late} the coaching time still counts as used.` : null;
  if (booking.method === 'BUNDLE') return booking.bundleSessionReturned ? 'One session came back to your bundle.' : booking.lateCancel ? `${late} the session still counts as used.` : null;
  if (booking.method === 'PASS') {
    if (booking.passDailyLimit === null) return 'Nothing was charged.';
    return booking.lateCancel ? `Nothing was charged. ${late} it still counts as ${dailyBookings(booking.passDailyLimit)} that day.` : 'Nothing was charged, and it doesn’t count as a booking for that day.';
  }
  if (!booking.price) return null;
  const back = [
    booking.creditsReturned > 0 && `${credits(booking.creditsReturned)} came back to your balance.`,
    booking.moneyReturned > 0 && `${money(booking.moneyReturned, currency)} was refunded${booking.method === 'COUNTER' ? ' by the club' : ' to how you paid'}.`,
  ].filter(Boolean);
  if (back.length) return back.join(' ');
  if (booking.lateCancel) return `${late} nothing came back.`;
  return booking.method === 'CREDITS' ? 'Nothing came back, because the club had already refunded those credits.' : null;
}

/** Who ended it, why, and what came back. */
function cancelledText(booking: MyBooking) {
  const reason = booking.cancelReason.trim().replace(/[.!?]$/u, '');
  // Staff can also cancel for someone who called, and then they give a reason.
  const who = booking.cancelledBy === 'SYSTEM' ? `${reason || 'It ran out of time'}, so it was released.`
    : [booking.cancelledBy === 'CLUB' ? 'Cancelled by the club.' : !reason && 'You cancelled this.', reason && `Reason: ${reason}.`].filter(Boolean).join(' ');
  return [who, cameBackText(booking)].filter(Boolean).join(' ');
}

/** What a table is called everywhere: "Normal Table 4". */
export const tableName = (table: { number: number }, tierName?: string | null) =>
  !tierName ? `Table ${table.number}` : /\btable$/iu.test(tierName.trim()) ? `${tierName.trim()} ${table.number}` : `${tierName.trim()} Table ${table.number}`;
/** "Premium Table 3", "Normal Table 1 and Normal Table 2", or nothing yet. backend/src/money/format.ts tablesName() says the same. */
export function tableText(tables: MyBooking['tables']) {
  if (!tables.length) return null;
  return new Intl.ListFormat('en-SG').format([...tables].sort((a, b) => a.number - b.number).map(table => tableName(table, table.tierName)));
}

export function paidText(booking: Pick<MyBooking, 'method' | 'price' | 'status' | 'bundleMinutes'>, currency = 'SGD') {
  if (booking.method === 'BUNDLE') return `${booking.bundleMinutes === undefined ? '1 session' : duration(booking.bundleMinutes)} from your coaching bundle`;
  if (booking.method === 'PASS') return 'Covered by your membership';
  if (booking.method === 'FREE') return 'Free';
  if (booking.method === 'CREDITS') return credits(booking.price);
  if (booking.method === 'COUNTER') return `${money(booking.price, currency)}, paid at the club`;
  return `${money(booking.price, currency)}${booking.status === 'CONFIRMED' ? ', paid online' : ''}`;
}

/** Exactly what cancelling now gives back, said before the person confirms. */
export function cancellationInput(booking: MyBooking, now = Date.now()): CancelBookingInput {
  const expectedLateCancel = booking.status === 'CONFIRMED' && Date.parse(booking.freeCancelUntil) < now;
  return { revision: booking.revision, expectedCreditsBack: expectedLateCancel ? 0 : booking.creditsBackNow, expectedLateCancel };
}

export function cancelOutcome(booking: MyBooking, now = Date.now()): { losesMoney: boolean; text: string } {
  if (booking.status === 'AWAITING_PAYMENT' || (booking.status === 'REQUESTED' && booking.method === 'CARD')) return { losesMoney: false, text: 'You haven’t paid, so there is nothing to give back. Your place is released.' };
  const expected = cancellationInput(booking, now);
  if (expected.expectedCreditsBack > 0) return {
    losesMoney: expected.expectedCreditsBack < booking.price,
    text: booking.method === 'CREDITS' ? `You get ${credits(expected.expectedCreditsBack)} back at ${booking.club.name}.`
      : `You get ${credits(expected.expectedCreditsBack)} at ${booking.club.name}, which don’t expire. The money does not go back to your card.`,
  };
  const tooLate = expected.expectedLateCancel ? `Free cancellation ended ${moment(booking.freeCancelUntil, booking.club.timezone)}. ` : '';
  if (booking.method === 'BUNDLE') return expected.expectedLateCancel
    ? { losesMoney: true, text: `${tooLate}${booking.bundleMinutes === undefined ? 'The session' : 'The coaching time'} still counts as used.` }
    : { losesMoney: false, text: booking.bundleMinutes === undefined ? 'One session goes back to your coaching bundle.' : `You get ${duration(booking.bundleMinutes)} back in your coaching bundle.` };
  if (booking.method === 'PASS') return tooLate && booking.status === 'CONFIRMED' && booking.passDailyLimit !== null
    ? { losesMoney: true, text: `${tooLate}Nothing was charged, but this still counts as ${dailyBookings(booking.passDailyLimit)} that day.` }
    : { losesMoney: false, text: 'Nothing was charged for this booking. Your table is released.' };
  if (booking.method === 'FREE' || booking.price === 0) return { losesMoney: false, text: 'This booking was free. Your place is released.' };
  if (!tooLate || booking.moneyReturned >= booking.price) return { losesMoney: false, text: `There is nothing more to give back: the club already refunded ${booking.method === 'CREDITS' ? 'the credits you used' : 'what you paid'}.` };
  return {
    losesMoney: true,
    text: `${tooLate}You get nothing back: ${booking.method === 'CREDITS' ? `the ${credits(booking.price)} you paid are` : `the ${money(booking.price - booking.moneyReturned)} you paid is`} not returned.`,
  };
}

/** The free-cancellation promise. How it is paid decides what comes back. */
export function freeCancelText(until: string, timezone: string, now = Date.now(), paid?: Pick<MyBooking, 'method' | 'price' | 'bundleMinutes'> & Partial<Pick<MyBooking, 'creditsBackNow'>>) {
  if (paid?.method === 'BUNDLE') {
    const what = paid.bundleMinutes === undefined ? 'the session' : 'the coaching time';
    return Date.parse(until) <= now
      ? `It’s too close to the start to cancel for free. If you cancel, ${what} still counts as used.`
      : `Cancel by ${moment(until, timezone)} to get ${what} back in your bundle. After that, ${what} still counts as used.`;
  }
  const nothing = paid?.method === 'PASS' ? 'it can still count as one of your membership bookings that day.' : 'you get nothing back.';
  if (Date.parse(until) <= now) return `It’s too close to the start to cancel for free. If you cancel, ${nothing}`;
  // Before it is booked there is only a price. Afterwards the club may have refunded some or all of it.
  const worth = paid?.creditsBackNow ?? paid?.price ?? 0;
  if (paid?.price && !worth) return `You can cancel until ${moment(until, timezone)}. The club already refunded what you paid, so nothing more comes back.`;
  const back = paid && (paid.method === 'CARD' || paid.method === 'COUNTER') && worth ? `: the ${money(worth)} then becomes credits at this club, not money back` : '';
  return `Free to cancel until ${moment(until, timezone)}${back}. After that ${nothing}`;
}
export function approvalText(needs: NonNullable<Quote['needsApproval']>, coachName: string | null, method: Quote['methods'][number]['method'] | null) {
  const who = needs === 'COACH' ? coachName ?? 'The coach' : 'The club';
  const held = needs === 'COACH' ? 'The time and a table are held for you while you wait.' : 'Your place is held while you wait.';
  const ending = needs === 'COACH' ? ' A request nobody answers ends after 24 hours, or 2 hours before the start if that is sooner.' : '';
  return `${who} has to say yes first. ${held}${ending} ${method === 'CARD' ? 'You pay only after a yes.' : 'If the answer is no, you get everything back.'}`;
}

/** The rule that keeps a membership someone has from paying for this table. */
export function refusedPassText({ pass, reason }: Quote['refusedPasses'][number], quote: Pick<Quote, 'startAt' | 'table'>, club: Pick<ClubSite, 'tiers' | 'timezone'>) {
  const your = `Your ${pass.name}`;
  if (reason === 'IN_USE') return `${your} already covers another table you have at this time. It covers one table at a time.`;
  if (reason === 'DAY_LIMIT') return `You’ve used ${pass.maxBookingsPerDay === 1 ? 'the one booking' : `the ${pass.maxBookingsPerDay} bookings`} a day your ${pass.name} covers. One you cancelled too late counts too.`;
  if (reason === 'DATES') return Date.parse(pass.startsAt) > Date.parse(quote.startAt) ? `${your} only starts ${moment(pass.startsAt, club.timezone)}.` : `${your} ends ${moment(pass.endsAt, club.timezone)}, before this booking is over.`;
  if (reason === 'TIME') return `${your} doesn’t cover this time. It works ${new Intl.ListFormat('en-SG').format(pass.windows.map(windowText))}.`;
  const covered = club.tiers.filter(tier => pass.tierIds.includes(tier.id)).map(tier => tier.name);
  return `${your} doesn’t cover ${club.tiers.find(tier => tier.id === quote.table?.tierId)?.name ?? 'these'} tables. It works for ${covered.length ? new Intl.ListFormat('en-SG').format(covered) : 'other'} tables.`;
}

/** What moving a paid booking does to someone's credits. Both ways it is
 * credits: more is taken from the balance, less comes back to it. */
export function moveDifference(booking: Pick<MyBooking, 'method' | 'price'>, newPrice: number, hours?: Quote['movingBundle']) {
  if (booking.method === 'PASS' || booking.method === 'FREE') return 'Moving costs nothing.';
  if (booking.method === 'BUNDLE') {
    // Prepaid hours by the minute pay the difference in length; an old bundle session keeps it.
    if (!hours) return 'It keeps its length, so it uses no more of your bundle.';
    const left = hours.remainingMinutes - hours.extraMinutes;
    if (hours.extraMinutes > 0) return `Uses ${duration(hours.extraMinutes)} more of your prepaid hours (${left > 0 ? `${duration(left)} left` : 'none left'} after this).`;
    if (hours.extraMinutes < 0) return `Gives ${duration(-hours.extraMinutes)} back to your prepaid hours.`;
    return 'It keeps its length, so it uses no more of your prepaid hours.';
  }
  const difference = newPrice - booking.price;
  if (!difference) return 'The price is the same.';
  return difference > 0 ? `This costs ${credits(difference)} more, taken from your credits.` : `This costs less: ${credits(-difference)} come${-difference === 100 ? 's' : ''} back to your credits.`;
}

/** Why this booking can't move there, when the quote already says so. */
export function moveProblem(booking: Pick<MyBooking, 'method' | 'price'>, quote: Pick<Quote, 'price' | 'methods' | 'startAt' | 'table' | 'refusedPasses' | 'movingBundle'>, club: Pick<ClubSite, 'tiers' | 'timezone'>) {
  if (booking.method === 'PASS') return quote.methods.some(method => method.method === 'PASS') ? null
    : `${quote.refusedPasses[0] ? refusedPassText(quote.refusedPasses[0], quote, club) : 'Your membership doesn’t cover that time or table.'} Pick another, or cancel and book again.`;
  if (booking.method === 'BUNDLE') {
    const hours = quote.movingBundle;
    // Never split with credits: the same prepaid hours pay all of it, or it stays as it is.
    return hours && !hours.enough ? `This needs ${duration(hours.extraMinutes)} more of your prepaid hours, and you have ${duration(Math.max(0, hours.remainingMinutes))} left. Pick a shorter length, or keep it as it is.` : null;
  }
  if (booking.method === 'FREE') return null;
  const balance = quote.methods.find(method => method.method === 'CREDITS')?.balance ?? 0;
  const extra = quote.price - booking.price;
  return extra > balance ? `This costs ${credits(extra)} more, and you have ${credits(balance)} at this club. Buy more, or pick a time or length that costs less.` : null;
}

/** "4 min left", for a place that is held. */
export function timeLeft(until: string, now: number) {
  const seconds = Math.max(0, Math.round((Date.parse(until) - now) / 1000));
  if (seconds >= 2 * 3600) return `${Math.floor(seconds / 3600)} hours left`;
  if (seconds >= 3600) return `1 hour ${Math.floor((seconds - 3600) / 60)} min left`;
  return seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left` : `${seconds} seconds left`;
}
/** Where the same kind of booking is made again. */
export const bookAgainHref = (slug: string, kind: MyBooking['kind']) => `/c/${slug}/${kind === 'TABLE' ? 'tables' : kind === 'CLASS' ? 'classes' : 'coaching'}`;
export const sessionLength = (startAt: string, endAt: string) => duration(Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60_000));
