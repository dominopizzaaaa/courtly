import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { allJobs, backgroundJobsHandler, lastFullPassAt, runBackgroundJobs } from '../src/background-jobs.js';
import express from 'express';
import { prisma } from '../src/db.js';
import type { EmailProvider } from '../src/email-provider.js';
import { queueOutboundEmail } from '../src/outbound-events.js';
import { processOutboundDeliveries } from '../src/outbound-worker.js';

afterAll(() => prisma.$disconnect());

it('says in /api/health when the last full background pass finished, and only scheduled passes count', async () => {
  await prisma.rateLimitCounter.deleteMany({ where: { namespace: 'background-pass' } });
  expect((await request(app).get('/api/health').expect(200)).body.backgroundJobs).toEqual({ lastFullPassAt: null });
  // Passes after visitors' requests, full or not, say nothing about the schedule.
  await runBackgroundJobs(allJobs.filter(job => job.name === 'email'));
  await runBackgroundJobs();
  expect(await lastFullPassAt()).toBeNull();
  // A wrong secret is refused and stamps nothing.
  const cron = express().get('/run', backgroundJobsHandler('right-secret', async () => ({ failed: [] })));
  await request(cron).get('/run').set('authorization', 'Bearer wrong-secret!').expect(404);
  expect(await lastFullPassAt()).toBeNull();
  const before = Date.now();
  await request(cron).get('/run').set('authorization', 'Bearer right-secret').expect(200);
  const at = await lastFullPassAt();
  expect(at!.getTime()).toBeGreaterThanOrEqual(before - 1_000);
  expect(at!.getTime()).toBeLessThanOrEqual(Date.now() + 1_000);
  expect((await request(app).get('/api/health').expect(200)).body.backgroundJobs).toEqual({ lastFullPassAt: at!.toISOString() });
}, 60_000);

it('gives back the emails it claimed but had no time for, so the next run takes them at once and none goes twice', async () => {
  const run = randomUUID();
  const mine = { dedupeKey: { startsWith: `burst:${run}:` } };
  // Older than anything another test left queued, so both claims are these rows.
  await prisma.$transaction(async tx => {
    for (let index = 0; index < 6; index += 1) await queueOutboundEmail(tx, { eventType: 'BOOKING_CANCELLED', dedupeKey: `burst:${run}:${index}`, recipientEmail: `burst-${index}@sample.test`, recipientName: 'Burst', title: 'Class cancelled', message: 'Sorry.' });
  });
  await prisma.outboundDelivery.updateMany({ where: mine, data: { availableAt: new Date('2000-01-01T00:00:00Z') } });
  const sent: string[] = [];
  const provider: EmailProvider = { kind: 'capture', send: async message => {
    // The second run may also take what another test left queued.
    if (message.to.email.startsWith('burst-')) sent.push(message.deliveryId);
    await new Promise(resolve => setTimeout(resolve, 80));
    return { providerMessageId: `slow_${message.deliveryId}`, acceptedAt: new Date() };
  } };
  const options = { provider, from: { email: 'updates@courtly.test', name: 'Courtly' }, limit: 6 };
  // Time for about two of the six.
  await processOutboundDeliveries({ ...options, until: Date.now() + 120 });
  const first = sent.length;
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(6);
  // Nothing of ours waits on a lease: what was not reached is free again now.
  expect(await prisma.outboundDelivery.count({ where: { ...mine, status: 'ACCEPTED' } })).toBe(first);
  expect(await prisma.outboundDelivery.count({ where: { ...mine, status: 'QUEUED', leaseToken: null, leasedUntil: null, attempts: 0 } })).toBe(6 - first);
  // Which is what "email (again)" does in the same pass.
  await processOutboundDeliveries(options);
  expect(await prisma.outboundDelivery.count({ where: { ...mine, status: 'ACCEPTED' } })).toBe(6);
  expect(sent).toHaveLength(6);
  expect(new Set(sent).size).toBe(6);
}, 30_000);
