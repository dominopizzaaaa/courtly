import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { bookingsJobs } from './bookings/jobs.js';
import { clubsJobs } from './clubs/jobs.js';
import { config } from './config.js';
import { createEmailProvider } from './email-provider.js';
import type { Job } from './jobs.js';
import { moneyJobs } from './money/jobs.js';
import { processOutboundDeliveries } from './outbound-worker.js';

export function outboundWorkerOptions() {
  return {
    provider: createEmailProvider({ mode: config.email.mode, apiKey: config.email.apiKey }),
    from: { email: config.email.fromAddress || 'disabled@courtly.invalid', name: config.email.fromName },
    ...(config.email.replyTo ? { replyTo: config.email.replyTo } : {}),
  };
}

// Email runs last so anything the earlier jobs queued leaves in this pass.
export const allJobs: Job[] = [
  ...bookingsJobs, ...moneyJobs, ...clubsJobs,
  { name: 'email', run: () => processOutboundDeliveries(outboundWorkerOptions()), afterWrites: () => config.email.enabled },
];

/**
 * One bounded pass of every background worker, for hosts that cannot keep a
 * process alive. The jobs lease or lock their own rows, so a pass may safely
 * overlap another pass or the long-running workers in index.ts.
 */
export async function runBackgroundJobs(jobs: Job[] = allJobs) {
  const failed: string[] = [];
  for (const job of jobs) {
    try { await job.run(); }
    catch (error) {
      // One failing worker must not starve the others.
      failed.push(job.name);
      console.error(`Background job failed: ${job.name}`, error);
    }
  }
  return { failed };
}

/** Deliver work a request just queued instead of waiting for the next sweep. */
export const runPostRequestJobs = () => runBackgroundJobs(allJobs.filter(job => job.afterWrites?.()));

/** Hidden unless CRON_SECRET is configured and presented as a bearer token. */
export function backgroundJobsHandler(secret: string, run = runBackgroundJobs): RequestHandler {
  return async (req, res) => {
    const presented = Buffer.from(req.get('authorization') || '');
    const expected = Buffer.from(`Bearer ${secret}`);
    if (!secret || presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
      res.status(404).json({ error: 'Route not found' });
      return;
    }
    const { failed } = await run();
    res.status(failed.length ? 500 : 200).json({ ok: !failed.length, failed });
  };
}

/** Hosts that keep a process alive run the same jobs on a timer. */
export function startBackgroundJobs(intervalMs = 60_000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runBackgroundJobs(); } finally { running = false; }
  };
  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
