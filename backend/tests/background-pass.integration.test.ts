import request from 'supertest';
import { afterAll, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { allJobs, backgroundJobsHandler, lastFullPassAt, runBackgroundJobs } from '../src/background-jobs.js';
import express from 'express';
import { prisma } from '../src/db.js';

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
