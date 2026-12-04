import { afterAll, beforeAll, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { creditBalance, grantCredits } from '../src/money/credits.js';
import { closeAbandonedOrders, expireCredits, warnEndingPasses, warnExpiringCredits } from '../src/money/jobs.js';
import { openOrder, recordCounterSale } from '../src/money/orders.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);
let sample: SampleClub;
const holder = () => ({ businessId: sample.club.id, userId: sample.player.id });
const told = (text: string) => prisma.notification.count({ where: { userId: sample.player.id, type: 'CREDITS_EXPIRING', body: { contains: text } } });
const emailEnabled = config.email.enabled;
beforeAll(async () => { config.email.enabled = true; sample = await prisma.$transaction(tx => createSampleClub(tx)); });
afterAll(async () => { config.email.enabled = emailEnabled; await prisma.$disconnect(); });

it('warns once, 14 days before credits expire, then empties them', async () => {
  const lot = await prisma.$transaction(tx => grantCredits(tx, holder(), { amount: 5000, source: 'ADMIN', label: 'Spring pack', usableFor: [], expiresAt: inDays(30) }));
  const at = (now: Date) => ({ now, businessId: sample.club.id });
  await warnExpiringCredits(at(inDays(15)));
  expect(await told('Spring pack')).toBe(0);
  await Promise.all([warnExpiringCredits(at(inDays(17))), warnExpiringCredits(at(inDays(17)))]);
  await warnExpiringCredits(at(inDays(18)));
  expect(await told('Spring pack')).toBe(1);

  await expireCredits(at(inDays(29)));
  expect((await prisma.creditLot.findUniqueOrThrow({ where: { id: lot.id } })).remaining).toBe(5000);
  await Promise.all([expireCredits(at(inDays(31))), expireCredits(at(inDays(31)))]);
  expect(await prisma.creditEntry.findMany({ where: { lotId: lot.id, reason: 'EXPIRE' } })).toEqual([expect.objectContaining({ delta: -5000 })]);
  expect(await creditBalance(prisma, holder(), null)).toBe(20000);
});

it('does not warn about short credits the moment they are given', async () => {
  await prisma.$transaction(tx => grantCredits(tx, holder(), { amount: 1000, source: 'ADMIN', label: 'Weekend', usableFor: [], expiresAt: inDays(3) }));
  await warnExpiringCredits({ businessId: sample.club.id });
  expect(await told('Weekend')).toBe(0);
});

it('reminds 3 days before a membership ends unless the next one is bought', async () => {
  const buy = () => recordCounterSale(sample.club, sample.player.id, { item: { kind: 'PASS', passPlanId: sample.passPlan.id }, amount: 0, note: '' }, sample.owner);
  const warn = (days: number) => warnEndingPasses({ now: inDays(days), businessId: sample.club.id });
  await buy();
  await warn(26);
  expect(await told('membership')).toBe(0);
  await buy();
  await warn(28);
  expect(await told('membership')).toBe(0);
  await warn(58); await warn(59);
  expect(await told('membership')).toBe(1);
});

it('closes purchases nobody paid for', async () => {
  const order = await openOrder(sample.club, sample.player.id, { kind: 'PACKAGE', packageId: sample.package.id });
  expect(await closeAbandonedOrders({ businessId: sample.club.id })).toBe(0);
  expect(await closeAbandonedOrders({ businessId: sample.club.id, now: inDays(2) })).toBe(1);
  expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('CANCELLED');
});

it('emails people about their own credits and membership before their address is confirmed', async () => {
  const buyer = await prisma.$transaction(tx => createSampleClub(tx));
  await prisma.user.update({ where: { id: buyer.player.id }, data: { emailVerifiedAt: null } });
  await prisma.$transaction(tx => grantCredits(tx, { businessId: buyer.club.id, userId: buyer.player.id }, { amount: 1000, source: 'ADMIN', label: 'Autumn', usableFor: [], expiresAt: inDays(20) }));
  await recordCounterSale(buyer.club, buyer.player.id, { item: { kind: 'PASS', passPlanId: buyer.passPlan.id }, amount: 0, note: '' }, buyer.owner);
  await warnExpiringCredits({ now: inDays(10), businessId: buyer.club.id });
  await warnEndingPasses({ now: inDays(28), businessId: buyer.club.id });
  const emails = await prisma.outboundDelivery.findMany({ where: { businessId: buyer.club.id, eventType: 'CREDITS_EXPIRING' } });
  expect(emails.map(email => email.status)).toEqual(['QUEUED', 'QUEUED']);
});
