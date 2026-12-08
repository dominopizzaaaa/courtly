import { describe, expect, it } from 'vitest';
import { club, sampleBooking } from '../e2e/fixtures/club';
import { bookingCalendarFile } from '../src/lib/booking/calendar-file';
import { bookingLengths, canResize, chooseAgainHref, classFrom, confirmHref, groupTimes, movedMinutes, moveLengths, readCoachingChoices, readConfirmTarget, readTableChoices } from '../src/lib/booking/choices';
import { forgetGuest, readGuest, saveGuest } from '../src/lib/booking/guest';
import { approvalText, bookingStatus, cameBackText, cancellationInput, cancelOutcome, freeCancelText, holdEnded, moveDifference, moveProblem, paidText, refusedPassText, tableName, tableText, timeLeft } from '../src/lib/booking/words';
import type { BookingTarget, PassRefusal, Quote } from '../src/lib/contract';

const today = '2026-12-04';
const now = Date.parse('2026-12-05T00:00:00Z');
const params = (href: string) => new URL(href, 'https://courtly.test').searchParams;

describe('choices in the address', () => {
  it('keeps later class pages independently of table advance limits and rejects impossible dates', () => {
    expect(classFrom('2027-03-05', today)).toBe('2027-03-05');
    for (const asked of ['2026-02-30', '2027-02-30', '2026-13-01', '2200-01-01', '2020-01-01', null]) expect(classFrom(asked, today)).toBe(today);
    expect(readTableChoices(new URLSearchParams('date=2027-02-30'), club, today).date).toBe(today);
  });
  it('starts with something sensible and drops what the club does not have', () => {
    expect(readTableChoices(new URLSearchParams(), club, today)).toEqual({ outletId: 'outlet-bm', minutes: 60, date: today, tierId: null, startAt: null, tableId: null });
    expect(readTableChoices(new URLSearchParams('outlet=other&minutes=45&date=2020-01-01&tier=gold&start=soon&table=99'), club, today)).toEqual({ outletId: 'outlet-bm', minutes: 60, date: today, tierId: null, startAt: null, tableId: null });
    expect(readTableChoices(new URLSearchParams('date=2027-06-01'), club, today).date).toBe(today);
    expect(readTableChoices(new URLSearchParams('date=2026-13-45'), club, today).date).toBe(today);
    expect(bookingLengths(club.rules)).toEqual([60, 90, 120, 150, 180]);
  });
  it('asks for a coach unless there is only one', () => {
    expect(readCoachingChoices(new URLSearchParams(), club, today).memberId).toBeNull();
    expect(readCoachingChoices(new URLSearchParams(), { ...club, coaches: [club.coaches[0]!] }, today).memberId).toBe('coach-chen');
  });
  const targets: BookingTarget[] = [
    { kind: 'TABLE', outletId: 'outlet-bm', startAt: '2026-12-11T11:30:00.000Z', minutes: 90, tableId: 'table-3', tierId: 'tier-normal' },
    { kind: 'TABLE', outletId: 'outlet-bm', startAt: '2026-12-11T11:30:00.000Z', minutes: 60, tableId: null, tierId: null },
    { kind: 'CLASS', bookingId: 'session-9' },
    { kind: 'COACHING', coachingTypeId: 'coaching-1', memberId: 'coach-lin', outletId: 'outlet-bm', startAt: '2026-12-11T11:30:00.000Z' },
  ];
  it('brings every choice back unchanged after signing in', () => {
    for (const target of targets) expect(readConfirmTarget(params(confirmHref(club.slug, target, '2026-12-11')), club)).toEqual({ date: '2026-12-11', target });
  });
  it('refuses a confirm link that is incomplete or does not fit the club', () => {
    for (const address of ['', 'kind=table&date=2026-12-11', 'kind=table&date=2026-12-11&outlet=outlet-bm&start=2026-12-11T11:30:00Z&minutes=45', 'kind=coaching&date=2026-12-11&outlet=outlet-bm&start=2026-12-11T11:30:00Z&session=coaching-1&coach=nobody', 'kind=class&date=2026-12-11']) expect(readConfirmTarget(new URLSearchParams(address), club), address).toBeNull();
  });
  it('keeps everything but the taken table when choosing again', () => {
    expect(Object.fromEntries(params(chooseAgainHref(club.slug, targets[0]!, '2026-12-11')))).toEqual({ outlet: 'outlet-bm', date: '2026-12-11', minutes: '90', start: '2026-12-11T11:30:00.000Z', tier: 'tier-normal' });
  });
  it('offers a new length when moving only where the price follows the length', () => {
    const hourly = { coaches: [{ ...club.coaches[0]!, hourlyPrice: 10_000 }, club.coaches[1]!] };
    const coaching = (changes: Parameters<typeof sampleBooking>[0]) => sampleBooking({ kind: 'COACHING', coaching: { coachingTypeId: null, memberId: 'coach-chen' }, ...changes });
    expect(canResize(sampleBooking(), club)).toBe(true);
    expect(canResize(sampleBooking({ method: 'CARD' }), club)).toBe(true);
    expect(canResize(sampleBooking({ method: 'FREE', price: 0 }), club)).toBe(false);
    expect(canResize(coaching({}), hourly)).toBe(true);
    expect(canResize(coaching({ method: 'BUNDLE', price: 0 }), hourly)).toBe(false);
    // Prepaid hours by the minute pay the difference in length.
    expect(canResize(coaching({ method: 'BUNDLE', price: 0, bundleMinutes: 60 }), hourly)).toBe(true);
    expect(canResize(coaching({ coaching: { coachingTypeId: 'coaching-1', memberId: 'coach-chen' } }), hourly)).toBe(false);
    expect(canResize(coaching({ coaching: { coachingTypeId: null, memberId: 'coach-lin' } }), hourly)).toBe(false);
    expect(canResize(sampleBooking({ kind: 'CLASS' }), club)).toBe(false);
    // A length staff gave it stays on offer, and the address can only pick an offered one.
    const lengths = moveLengths(bookingLengths(club.rules), 240);
    expect(lengths).toEqual([60, 90, 120, 150, 180, 240]);
    expect(movedMinutes(new URLSearchParams('minutes=90'), lengths, 240)).toBe(90);
    expect(movedMinutes(new URLSearchParams('minutes=75'), lengths, 240)).toBe(240);
    expect(movedMinutes(new URLSearchParams(), lengths, 60)).toBe(60);
  });
  it('splits a day into parts and leaves empty ones out', () => {
    const slots = [8, 11, 12, 18, 21].map(hour => ({ startAt: String(hour) }));
    expect(groupTimes(slots, Number).map(group => [group.label, group.slots.length])).toEqual([['Morning', 2], ['Afternoon', 1], ['Evening', 2]]);
    expect(groupTimes(slots.slice(4), Number)).toHaveLength(1);
  });
});

describe('what a booking says', () => {
  it('changes an unchanged cancellation snapshot at the deadline without withholding unanswered request returns', () => {
    const booking = sampleBooking();
    const deadline = Date.parse(booking.freeCancelUntil);
    expect(cancelOutcome(booking, deadline - 1).text).toContain('12 credits back');
    expect(cancelOutcome(booking, deadline).text).toContain('12 credits back');
    expect(cancelOutcome(booking, deadline + 1)).toMatchObject({ losesMoney: true, text: expect.stringContaining('nothing back') });
    expect(cancellationInput(booking, deadline + 1)).toEqual({ revision: booking.revision, expectedCreditsBack: 0, expectedLateCancel: true });
    expect(cancelOutcome({ ...booking, status: 'REQUESTED' }, deadline + 1).text).toContain('12 credits back');
    expect(cancelOutcome({ ...booking, method: 'PASS', price: 0, creditsBackNow: 0, passDailyLimit: 1 }, deadline + 1).text).toContain('still counts');
  });
  it('names tables the way people ask for them', () => {
    expect(tableName({ number: 4 }, 'Normal')).toBe('Normal Table 4');
    expect(tableName({ number: 4 }, 'Normal table')).toBe('Normal table 4');
    expect(tableName({ number: 4 })).toBe('Table 4');
    expect(tableText([{ id: 'a', number: 1, tierName: 'Normal' }, { id: 'b', number: 2, tierName: 'Normal' }])).toBe('Normal Table 1 and Normal Table 2');
  });
  it('puts every status in plain words', () => {
    expect(bookingStatus(sampleBooking(), now)).toEqual({ label: 'Booked', tone: 'success', detail: null });
    expect(bookingStatus(sampleBooking({ kind: 'COACHING', status: 'REQUESTED', coachName: 'Chen Coach', holdExpiresAt: '2026-12-06T00:00:00Z' }), now)).toMatchObject({ label: 'Waiting for the coach', detail: 'Chen Coach has to say yes by Sun, 6 Dec, 8:00 am. If not, you get everything back.' });
    expect(bookingStatus(sampleBooking({ kind: 'CLASS', status: 'REQUESTED', method: 'CARD' }), now).detail).toBe('The club has to say yes. You pay after that.');
    expect(bookingStatus(sampleBooking({ status: 'AWAITING_PAYMENT', holdExpiresAt: '2026-12-05T00:10:00Z' }), now).detail).toContain('Pay by');
    expect(bookingStatus(sampleBooking({ moveToStartAt: '2026-12-12T11:30:00Z', coachName: 'Chen Coach' }), now).label).toBe('Move requested');
    expect(bookingStatus(sampleBooking(), Date.parse('2026-12-12T00:00:00Z')).label).toBe('Finished');
    expect(bookingStatus(sampleBooking({ attendance: 'ABSENT' }), Date.parse('2026-12-12T00:00:00Z')).label).toBe('Missed');
    const cancelled = (changes: Parameters<typeof sampleBooking>[0]) => bookingStatus(sampleBooking({ status: 'CANCELLED', ...changes }), now).detail;
    expect(cancelled({ cancelledBy: 'CLUB', cancelReason: 'Hall closed', creditsReturned: 1200 })).toBe('Cancelled by the club. Reason: Hall closed. 12 credits came back to your balance.');
    expect(cancelled({ cancelledBy: 'PLAYER', creditsReturned: 1200 })).toBe('You cancelled this. 12 credits came back to your balance.');
    expect(cancelled({ cancelledBy: 'PLAYER', lateCancel: true })).toBe('You cancelled this. It was after the free cancellation time, so nothing came back.');
    expect(cancelled({ cancelledBy: 'SYSTEM', cancelReason: 'Not paid in time', method: 'CARD' })).toBe('Not paid in time, so it was released.');
  });
  it('says what came back, with the amount, however it was paid', () => {
    const back = (changes: Parameters<typeof sampleBooking>[0]) => cameBackText(sampleBooking({ status: 'CANCELLED', ...changes }));
    for (const method of ['CREDITS', 'CARD', 'COUNTER'] as const) {
      expect(back({ method, price: 8000, creditsReturned: 8000 })).toBe('80 credits came back to your balance.');
      expect(back({ method, lateCancel: true })).toBe('It was after the free cancellation time, so nothing came back.');
    }
    expect(back({ method: 'CREDITS', creditsReturned: 700 })).toBe('7 credits came back to your balance.');
    expect(back({ method: 'CREDITS' })).toBe('Nothing came back, because the club had already refunded those credits.');
    expect(back({ method: 'CARD', lateCancel: true, moneyReturned: 500 })).toBe('S$5 was refunded to how you paid.');
    expect(back({ method: 'COUNTER', moneyReturned: 1200 })).toBe('S$12 was refunded by the club.');
    expect(back({ method: 'CARD' })).toBeNull(); // released before it was paid
    const pass = { method: 'PASS', price: 0 } as const;
    expect(back({ ...pass })).toBe('Nothing was charged.');
    expect(back({ ...pass, passDailyLimit: 2 })).toBe('Nothing was charged, and it doesn’t count as a booking for that day.');
    expect(back({ ...pass, passDailyLimit: 2, lateCancel: true })).toContain('it still counts as one of your 2 membership bookings that day.');
  });
  it('stops asking for money or an answer once the time is over', () => {
    const unpaid = sampleBooking({ status: 'AWAITING_PAYMENT', method: 'CARD', holdExpiresAt: new Date(now).toISOString() });
    expect([holdEnded(unpaid, now - 1), holdEnded(unpaid, now), holdEnded(sampleBooking(), now)]).toEqual([false, true, false]);
    expect(bookingStatus(unpaid, now).label).toBe('Not paid in time');
    expect(bookingStatus({ ...unpaid, status: 'REQUESTED', method: 'CREDITS' }, now).detail).toBe('Nobody answered in time, so this request has ended. Your credits come back by themselves.');
  });
  it('says exactly what cancelling gives back', () => {
    expect(cancelOutcome(sampleBooking(), now)).toEqual({ losesMoney: false, text: 'You get 12 credits back at Bukit Merah Table Tennis.' });
    expect(cancelOutcome(sampleBooking({ method: 'CARD' }), now).text).toContain('which don’t expire. The money does not go back to your card.');
    expect(cancelOutcome(sampleBooking({ creditsBackNow: 0 }), Date.parse('2026-12-10T00:00:00Z'))).toEqual({ losesMoney: true, text: 'Free cancellation ended Tue, 8 Dec, 7:30 pm. You get nothing back: the 12 credits you paid are not returned.' });
    expect(cancelOutcome(sampleBooking({ method: 'PASS', price: 0, creditsBackNow: 0, passDailyLimit: 2 }), now)).toEqual({ losesMoney: false, text: 'Nothing was charged for this booking. Your table is released.' });
    const late = Date.parse('2026-12-10T00:00:00Z');
    expect(cancelOutcome(sampleBooking({ method: 'PASS', price: 0, creditsBackNow: 0, passDailyLimit: 2 }), late)).toEqual({ losesMoney: true, text: 'Free cancellation ended Tue, 8 Dec, 7:30 pm. Nothing was charged, but this still counts as one of your 2 membership bookings that day.' });
    expect(cancelOutcome(sampleBooking({ method: 'PASS', price: 0, creditsBackNow: 0 }), late).losesMoney).toBe(false);
    expect(cancelOutcome(sampleBooking({ method: 'CARD', creditsBackNow: 0, moneyReturned: 1200 }), late).text).toBe('There is nothing more to give back: the club already refunded what you paid.');
    expect(cancelOutcome(sampleBooking({ status: 'AWAITING_PAYMENT', method: 'CARD', creditsBackNow: 0 }), now).text).toContain('You haven’t paid');
  });
  const quoted = (price: number, methods: Quote['methods']) => ({ price, methods, startAt: '2026-12-11T11:30:00Z', table: { id: 'table-3', number: 3, tierId: 'tier-premium' }, refusedPasses: [] });
  it('explains limits, approval, moving and payment', () => {
    expect(freeCancelText('2026-12-08T11:30:00Z', club.timezone, now)).toBe('Free to cancel until Tue, 8 Dec, 7:30 pm. After that you get nothing back.');
    expect(freeCancelText('2026-12-01T11:30:00Z', club.timezone, now)).toContain('too close to the start');
    expect(freeCancelText('2026-12-08T11:30:00Z', club.timezone, now, { method: 'CARD', price: 1200 })).toBe('Free to cancel until Tue, 8 Dec, 7:30 pm: the S$12 then becomes credits at this club, not money back. After that you get nothing back.');
    expect(freeCancelText('2026-12-08T11:30:00Z', club.timezone, now, { method: 'CARD', price: 1200, creditsBackNow: 500 })).toContain('the S$5 then becomes credits');
    expect(freeCancelText('2026-12-08T11:30:00Z', club.timezone, now, { method: 'CARD', price: 1200, creditsBackNow: 0 })).toBe('You can cancel until Tue, 8 Dec, 7:30 pm. The club already refunded what you paid, so nothing more comes back.');
    expect(approvalText('COACH', 'Chen Coach', 'CARD')).toMatch(/^Chen Coach has to say yes first\..*You pay only after a yes\.$/u);
    expect(approvalText('CLUB', null, 'CREDITS')).toBe('The club has to say yes first. Your place is held while you wait. If the answer is no, you get everything back.');
    expect(moveDifference(sampleBooking(), 1800)).toBe('This costs 6 credits more, taken from your credits.');
    expect(moveDifference(sampleBooking(), 1100)).toBe('This costs less: 1 credit comes back to your credits.');
    expect(moveDifference(sampleBooking(), 600)).toBe('This costs less: 6 credits come back to your credits.');
    expect(moveDifference(sampleBooking({ kind: 'COACHING', method: 'BUNDLE', price: 0 }), 8000)).toBe('It keeps its length, so it uses no more of your bundle.');
    expect(moveProblem(sampleBooking({ kind: 'COACHING', method: 'BUNDLE', price: 0 }), quoted(8000, [{ method: 'CREDITS', balance: 0, enough: false }]), club)).toBeNull();
    const hours = sampleBooking({ kind: 'COACHING', method: 'BUNDLE', price: 0, bundleMinutes: 60 });
    expect(moveDifference(hours, 15_000, { extraMinutes: 30, remainingMinutes: 180, enough: true })).toBe('Uses 30 min more of your prepaid hours (2.5 hours left after this).');
    expect(moveDifference(hours, 15_000, { extraMinutes: 60, remainingMinutes: 60, enough: true })).toBe('Uses 1 hour more of your prepaid hours (none left after this).');
    expect(moveDifference(hours, 5000, { extraMinutes: -30, remainingMinutes: 0, enough: true })).toBe('Gives 30 min back to your prepaid hours.');
    expect(moveDifference(hours, 10_000, { extraMinutes: 0, remainingMinutes: 0, enough: true })).toBe('It keeps its length, so it uses no more of your prepaid hours.');
    expect(moveProblem(hours, { ...quoted(15_000, []), movingBundle: { extraMinutes: 30, remainingMinutes: 180, enough: true } }, club)).toBeNull();
    expect(moveProblem(hours, { ...quoted(20_000, []), movingBundle: { extraMinutes: 60, remainingMinutes: 30, enough: false } }, club)).toBe('This needs 1 hour more of your prepaid hours, and you have 30 min left. Pick a shorter length, or keep it as it is.');
    expect(moveDifference(sampleBooking({ method: 'PASS', price: 0 }), 1800)).toBe('Moving costs nothing.');
    expect(moveProblem(sampleBooking({ method: 'PASS', price: 0 }), quoted(1200, [{ method: 'CREDITS', balance: 0, enough: false }]), club)).toContain('doesn’t cover that time or table');
    expect(moveProblem(sampleBooking({ method: 'PASS', price: 0 }), quoted(1200, [{ method: 'PASS', passId: 'p', name: 'Off-peak' }]), club)).toBeNull();
    expect(moveProblem(sampleBooking(), quoted(1800, [{ method: 'CREDITS', balance: 500, enough: false }]), club)).toBe('This costs 6 credits more, and you have 5 credits at this club. Buy more, or pick a time or length that costs less.');
    expect(moveProblem(sampleBooking(), quoted(1800, [{ method: 'CREDITS', balance: 600, enough: false }]), club)).toBeNull();
    const pass = { id: 'p', name: 'Off-peak membership', startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z', windows: club.passPlans[0]!.windows, tierIds: ['tier-normal'], maxBookingsPerDay: 2 };
    const why = (reason: PassRefusal) => refusedPassText({ pass, reason }, quoted(1200, []), club);
    expect(why('TIER')).toBe('Your Off-peak membership doesn’t cover Premium tables. It works for Normal tables.');
    expect(why('TIME')).toBe('Your Off-peak membership doesn’t cover this time. It works Mon to Fri, 8 am to 12 pm.');
    expect(why('DATES')).toBe('Your Off-peak membership ends Thu, 31 Dec, 8:00 am, before this booking is over.');
    expect(why('IN_USE')).toBe('Your Off-peak membership already covers another table you have at this time. It covers one table at a time.');
    expect(why('DAY_LIMIT')).toBe('You’ve used the 2 bookings a day your Off-peak membership covers. One you cancelled too late counts too.');
    expect(paidText(sampleBooking({ method: 'CARD' }))).toBe('S$12, paid online');
    expect([45_000, 600_000, 3_600_000 + 300_000, 5 * 3_600_000].map(ms => timeLeft(new Date(now + ms).toISOString(), now))).toEqual(['45 seconds left', '10:00 left', '1 hour 5 min left', '5 hours left']);
  });
});

describe('who a booking is for', () => {
  const kept = new Map<string, string>();
  const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
  const child = { forOther: true, name: 'Little One', age: '8' };
  it('survives leaving the page, for the same person and the same kind of booking only', () => {
    saveGuest('ann:club:CLASS', child, store);
    expect(readGuest('ann:club:CLASS', store)).toEqual(child);
    expect(readGuest('ben:club:CLASS', store)).toBeNull();
    expect(kept.size).toBe(0); // someone else on this tab, so it is gone
  });
  it('is forgotten when it is booked, or no longer for someone else', () => {
    saveGuest('ann:club:CLASS', child, store); forgetGuest(store);
    expect(kept.size).toBe(0);
    saveGuest('ann:club:CLASS', child, store); saveGuest('ann:club:CLASS', { ...child, forOther: false }, store);
    expect(kept.size).toBe(0);
    store.setItem('courtly:booking-guest', 'not json');
    expect(readGuest('ann:club:CLASS', store)).toBeNull();
  });
});

describe('the calendar file', () => {
  const file = bookingCalendarFile(sampleBooking({ guestName: 'Ann; "A", Tan', club: { ...sampleBooking().club, name: 'Bukit Merah, 乒乓球俱乐部 '.repeat(5).trim() } }), 'https://courtly.test', now);
  it('is valid for strict calendars', () => {
    expect(file).toMatch(/^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/u);
    expect(file.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(file.replaceAll('\r\n', '')).not.toContain('\n');
    for (const line of file.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
  it('holds the time in UTC and escapes what people typed', () => {
    const unfolded = file.replaceAll('\r\n ', '');
    expect(unfolded).toContain('DTSTART:20261211T113000Z');
    expect(unfolded).toContain('DTEND:20261211T123000Z');
    expect(unfolded).toContain(String.raw`For Ann\; "A"\, Tan`);
    expect(unfolded).toContain('UID:place-1@courtly');
  });
});
