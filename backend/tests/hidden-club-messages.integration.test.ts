import { afterAll, beforeAll, expect, it } from 'vitest';
import { sendReminders } from '../src/bookings/jobs.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { warnEndingPasses, warnExpiringCredits } from '../src/money/jobs.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { signIn } from './helpers/session.js';

/** A suspended club's page answers "not found", also to its own players. What
 * they already hold there still gets its messages, without a link to that page. */
const DAY = 86_400_000;
let sample: SampleClub;
const emailEnabled = config.email.enabled;
beforeAll(async () => { config.email.enabled = true; sample = await prisma.$transaction(tx => createSampleClub(tx)); });
afterAll(async () => { config.email.enabled = emailEnabled; await prisma.$disconnect(); });

it('keeps reminding people of a hidden club, and never links to the page they cannot open', async () => {
  const holder = { businessId: sample.club.id, userId: sample.player.id };
  const start = new Date(Date.now() + 20 * 3_600_000);
  const booking = await prisma.booking.create({ data: {
    businessId: sample.club.id, outletId: sample.outlet.id, kind: 'TABLE', startAt: start, endAt: new Date(start.getTime() + 3_600_000),
    tables: { create: [{ tableId: sample.tables[0]!.id, startAt: start, endAt: start }] },
    places: { create: { userId: sample.player.id, status: 'CONFIRMED', method: 'FREE', price: 0, createdAt: new Date(Date.now() - 3 * DAY) } },
  }, include: { places: true } });
  await prisma.$transaction(tx => grantCredits(tx, holder, { amount: 5000, source: 'ADMIN', label: 'Hidden pack', usableFor: [], expiresAt: new Date(Date.now() + 5 * DAY) }));
  await prisma.creditLot.updateMany({ where: { ...holder, label: 'Hidden pack' }, data: { createdAt: new Date(Date.now() - 3 * DAY) } });
  await prisma.pass.create({ data: { ...holder, planId: sample.passPlan.id, name: 'Hidden membership', tierIds: [], windows: [], startsAt: new Date(Date.now() - 20 * DAY), endsAt: new Date(Date.now() + 2 * DAY) } });
  await prisma.business.update({ where: { id: sample.club.id }, data: { status: 'SUSPENDED' } });

  await sendReminders();
  await warnExpiringCredits({ businessId: sample.club.id });
  await warnEndingPasses({ businessId: sample.club.id });

  const player = await signIn(sample.player);
  const alerts: Array<{ title: string; href: string }> = (await player.get('/api/me/notifications')).body.items;
  const emails = (await prisma.outboundDelivery.findMany({ where: { recipientUserId: sample.player.id, status: 'QUEUED' } })).map(row => row.payload as { title: string; actionUrl: string; actionLabel?: string });
  const hrefOf = (start: string) => alerts.find(alert => alert.title.startsWith(start))?.href;
  const mail = (start: string) => emails.find(email => email.title.startsWith(start));
  // The booking still gets its reminder, to the person's own booking.
  expect(hrefOf('Coming up')).toBe(`/bookings/${booking.places[0]!.id}`);
  expect(mail('Coming up')!.actionUrl).toBe(`${config.publicAppOrigin}/bookings/${booking.places[0]!.id}`);
  // Credits and a membership are still announced, with a page that opens.
  for (const title of ['50 credits expire soon', 'Your Hidden membership ends soon']) {
    expect(hrefOf(title)).toBe('/wallet');
    expect(mail(title)).toMatchObject({ actionUrl: `${config.publicAppOrigin}/wallet`, actionLabel: 'See what you have' });
  }
  expect(JSON.stringify([alerts, emails])).not.toContain(`/c/${sample.club.slug}`);
  for (const path of [`/api/public/clubs/${sample.club.slug}`]) expect((await player.get(path)).status).toBe(404);

  // Live again, the same alerts lead to the club as their senders meant.
  await prisma.business.update({ where: { id: sample.club.id }, data: { status: 'LIVE' } });
  const after: Array<{ title: string; href: string }> = (await player.get('/api/me/notifications')).body.items;
  expect(after.find(alert => alert.title === '50 credits expire soon')!.href).toBe(`/c/${sample.club.slug}`);
});
