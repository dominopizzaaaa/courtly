import { describe, expect, it } from 'vitest';
import { club, sampleBooking } from '../e2e/fixtures/club';
import { bookingCalendarFile } from '../src/lib/booking/calendar-file';
import { bookingLengths, chooseAgainHref, confirmHref, groupTimes, readCoachingChoices, readConfirmTarget, readTableChoices } from '../src/lib/booking/choices';
import { approvalText, bookingStatus, cancelOutcome, freeCancelText, moveDifference, moveProblem, packagesFor, paidText, passNotCovering, tableName, tableText, timeLeft } from '../src/lib/booking/words';
import type { BookingTarget } from '../src/lib/contract';

const today = '2026-12-04';
const now = Date.parse('2026-12-05T00:00:00Z');
const params = (href: string) => new URL(href, 'https://courtly.test').searchParams;

describe('choices in the address', () => {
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
  it('splits a day into parts and leaves empty ones out', () => {
    const slots = [8, 11, 12, 18, 21].map(hour => ({ startAt: String(hour) }));
    expect(groupTimes(slots, Number).map(group => [group.label, group.slots.length])).toEqual([['Morning', 2], ['Afternoon', 1], ['Evening', 2]]);
    expect(groupTimes(slots.slice(4), Number)).toHaveLength(1);
  });
});

describe('what a booking says', () => {
  it('names tables the way people ask for them', () => {
    expect(tableName({ number: 4 }, 'Normal')).toBe('Normal Table 4');
    expect(tableName({ number: 4 }, 'Normal table')).toBe('Normal table 4');
    expect(tableName({ number: 4 })).toBe('Table 4');
    expect(tableText([{ id: 'a', number: 1, tierName: 'Normal' }, { id: 'b', number: 2, tierName: 'Normal' }])).toBe('Tables 1 and 2');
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
    expect(cancelled({ cancelledBy: 'CLUB', cancelReason: 'Hall closed' })).toBe('Cancelled by the club. Reason: Hall closed. 12 credits came back to your balance.');
    expect(cancelled({ cancelledBy: 'PLAYER' })).toBe('You cancelled this. 12 credits came back to your balance.');
    expect(cancelled({ cancelledBy: 'PLAYER', lateCancel: true })).toBe('You cancelled this. It was after the free cancellation time, so nothing came back.');
    expect(cancelled({ cancelledBy: 'SYSTEM', cancelReason: 'Not paid in time', method: 'CARD' })).toBe('Not paid in time, so it was released.');
  });
  it('says exactly what cancelling gives back', () => {
    expect(cancelOutcome(sampleBooking(), now)).toEqual({ losesMoney: false, text: 'You get 12 credits back at Bukit Merah Table Tennis.' });
    expect(cancelOutcome(sampleBooking({ method: 'CARD' }), now).text).toContain('which don’t expire. The money does not go back to your card.');
    expect(cancelOutcome(sampleBooking({ creditsBackNow: 0 }), Date.parse('2026-12-10T00:00:00Z'))).toEqual({ losesMoney: true, text: 'Free cancellation ended Tue, 8 Dec, 7:30 pm. You get nothing back: the 12 credits you paid are not returned.' });
    expect(cancelOutcome(sampleBooking({ method: 'PASS', price: 0, creditsBackNow: 0 }), now).losesMoney).toBe(false);
    expect(cancelOutcome(sampleBooking({ status: 'AWAITING_PAYMENT', method: 'CARD', creditsBackNow: 0 }), now).text).toContain('You haven’t paid');
  });
  it('explains limits, approval, moving and payment', () => {
    expect(freeCancelText('2026-12-08T11:30:00Z', club.timezone, now)).toBe('Free to cancel until Tue, 8 Dec, 7:30 pm. After that you get nothing back.');
    expect(freeCancelText('2026-12-01T11:30:00Z', club.timezone, now)).toContain('too close to the start');
    expect(approvalText('COACH', 'Chen Coach', 'CARD')).toMatch(/^Chen Coach has to say yes first\..*You pay only after a yes\.$/u);
    expect(approvalText('CLUB', null, 'CREDITS')).toBe('The club has to say yes first. Your place is held while you wait. If the answer is no, you get everything back.');
    expect(moveDifference(sampleBooking(), 1800)).toBe('The new time costs 6 credits more, taken from your credits.');
    expect(moveDifference(sampleBooking(), 1100)).toBe('The new time costs less. You get 1 credit back.');
    expect(moveDifference(sampleBooking({ method: 'PASS', price: 0 }), 1800)).toBe('Moving costs nothing.');
    expect(moveProblem(sampleBooking({ method: 'PASS', price: 0 }), { price: 1200, methods: [{ method: 'CREDITS', balance: 0, enough: false }] })).toContain('doesn’t cover that time or table');
    expect(moveProblem(sampleBooking({ method: 'PASS', price: 0 }), { price: 1200, methods: [{ method: 'PASS', passId: 'p', name: 'Off-peak' }] })).toBeNull();
    expect(moveProblem(sampleBooking(), { price: 1800, methods: [{ method: 'CREDITS', balance: 500, enough: false }] })).toBe('The new time costs 6 credits more, and you have 5 credits for tables. Buy more, or pick a time that costs less.');
    expect(moveProblem(sampleBooking(), { price: 1800, methods: [{ method: 'CREDITS', balance: 600, enough: false }] })).toBeNull();
    expect(passNotCovering({ id: 'p', name: 'Off-peak membership', startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z', windows: club.passPlans[0]!.windows, tierIds: ['tier-normal'], maxBookingsPerDay: 2 }, club.tiers))
      .toBe('Your Off-peak membership doesn’t cover this booking. It works for Normal tables, Mon to Fri, 8 am to 12 pm, up to 2 a day.');
    expect(paidText(sampleBooking({ method: 'CARD' }))).toBe('S$12, paid online');
    expect([45_000, 600_000, 3_600_000 + 300_000, 5 * 3_600_000].map(ms => timeLeft(new Date(now + ms).toISOString(), now))).toEqual(['45 seconds left', '10:00 left', '1 hour 5 min left', '5 hours left']);
  });
  it('offers only packages that pay for this kind of booking', () => {
    expect(packagesFor(club.packages, 'TABLE').map(item => item.id)).toEqual(['package-12', 'package-any']);
    expect(packagesFor(club.packages, 'COACHING').map(item => item.id)).toEqual(['package-any']);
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
