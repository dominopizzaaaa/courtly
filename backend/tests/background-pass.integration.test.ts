import request from 'supertest';
import { afterAll, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { allJobs, lastFullPassAt, runBackgroundJobs } from '../src/background-jobs.js';
import { prisma } from '../src/db.js';

afterAll(() => prisma.$disconnect());

it('says in /api/health when the last full background pass finished, and only full passes count', async () => {
  await prisma.rateLimitCounter.deleteMany({ where: { namespace: 'background-pass' } });
  expect((await request(app).get('/api/health').expect(200)).body.backgroundJobs).toEqual({ lastFullPassAt: null });
  // A pass after a write runs only some jobs, and says nothing about the schedule.
  await runBackgroundJobs(allJobs.filter(job => job.name === 'email'));
  expect(await lastFullPassAt()).toBeNull();
  const before = Date.now();
  await runBackgroundJobs();
  const at = await lastFullPassAt();
  expect(at!.getTime()).toBeGreaterThanOrEqual(before - 1_000);
  expect(at!.getTime()).toBeLessThanOrEqual(Date.now() + 1_000);
  expect((await request(app).get('/api/health').expect(200)).body.backgroundJobs).toEqual({ lastFullPassAt: at!.toISOString() });
}, 60_000);
