import { expect, it } from 'vitest';
import type { NotificationItem } from '../src/lib/contract';
import { notificationSummary } from '../src/lib/notification-summary';

const clubName = 'Table Tennis Club';
const when = 'Tue 8 Dec, 9:00 am to 10:30 am';
const booking: NotificationItem = {
  id: 'notice-1', type: 'BOOKING_CONFIRMED', title: 'Booked: Private Table 7',
  body: `${when} at ${clubName}, Main hall. 167 Jalan Bukit Merah #01-10.`,
  href: '/bookings/place-1', clubName, readAt: null, createdAt: '2026-12-07T15:58:00.000Z',
};

it('keeps the time in player booking confirmations, acceptances and reminders', () => {
  expect(notificationSummary(booking)).toBe(when);
  expect(notificationSummary({ ...booking, type: 'REQUEST_ACCEPTED', title: 'Accepted: Private Table 7' })).toBe(when);
  expect(notificationSummary({ ...booking, type: 'BOOKING_REMINDER', title: 'Coming up: Private Table 7' })).toBe(when);
  expect(notificationSummary({ ...booking, clubName: 'Renamed Table Tennis Club' })).toBe(when);
});

it('leaves guest and repeat booking details to the booking page', () => {
  for (const body of [
    `${booking.body} For Sam.`,
    `${when} at ${clubName}, Main hall, and 2 more weekly dates.`,
  ]) expect(notificationSummary({ ...booking, body })).toBe(when);
});

it('shows expiry in old and new top-up notices', () => {
  const topUp: NotificationItem = { ...booking, type: 'CREDITS_ADDED', title: '192 credits added', href: '/wallet' };
  for (const body of [
    `You have 10 + 2 at ${clubName}. For tables only. Use the credits by Sat 5 Jun, 7:09 pm.`,
    `192 credits were added to your balance at ${clubName}. Use the credits by Sat 5 Jun, 7:09 pm.`,
  ]) expect(notificationSummary({ ...topUp, body })).toBe('Use by Sat 5 Jun, 7:09 pm.');
  expect(notificationSummary({
    ...topUp, body: `192 credits were added to your balance at ${clubName}. The credits don’t expire.`,
  })).toBe('No expiry.');
});

it('keeps refund timing and membership instructions without repeating the amount', () => {
  expect(notificationSummary({
    ...booking, type: 'PAYMENT_REFUNDED', title: 'S$20 refunded', href: '/orders/order-1',
    body: `${clubName} refunded S$20 for your membership. It goes back to how you paid. Banks can take up to 10 days to show it. You can start your next membership today.`,
  })).toBe('For your membership. Allow up to 10 days for it to reach your original payment method. You can start your next membership today.');
});

it('keeps payment deadlines and staff reminders intact', () => {
  const body = `${when} at ${clubName}, Main hall. Pay by Tue 8 Dec, 8:00 am or the place is released.`;
  expect(notificationSummary({ ...booking, type: 'PAYMENT_NEEDED', body })).toBe(body);
  expect(notificationSummary({
    ...booking, type: 'BOOKING_REMINDER', href: '/manage/sample-club/calendar?booking=booking-1',
  })).toBe(booking.body);
});
