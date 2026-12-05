import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { adminJobs } from './admin-session.js';
import { bookingsJobs } from './bookings/jobs.js';
import { clubsJobs } from './clubs/jobs.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { createEmailProvider } from './email-provider.js';
import type { Job } from './jobs.js';
import { moneyJobs } from './money/jobs.js';
import { processOutboundDeliveries } from './outbound-worker.js';
import { privacyJobs } from './privacy-news.js';

export function outboundWorkerOptions() {
  return {
    provider: createEmailProvider({ mode: config.email.mode, apiKey: config.email.apiKey }),
    from: { email: config.email.fromAddress || 'disabled@courtly.invalid', name: config.email.fromName },
    ...(config.email.replyTo ? { replyTo: config.email.replyTo } : {}),
    // Resend takes two requests a second unless asked for more.
    ...(config.email.mode === 'resend' ? { minIntervalMs: 550 } : {}),
  };
}

/** A cancelled class can queue hundreds of messages, so keep going while there is time. */
async function sendQueuedEmail(until: number) {
  while (Date.now() < until && await processOutboundDeliveries({ ...outboundWorkerOptions(), until }) > 0);
}

const email: Job = { name: 'email', run: sendQueuedEmail, afterWrites: () => config.email.enabled };
// Email runs first, so what a request just queued (a confirmation, a reset link)
// never waits behind a slow calendar or Stripe call that overran its share. It
// runs again last, so anything the other jobs queued leaves in this pass too.
export const allJobs: Job[] = [
  email, ...bookingsJobs, ...moneyJobs, ...clubsJobs, ...privacyJobs, ...adminJobs, { ...email, name: 'email (again)' },
];

/** Vercel ends a function after 60 seconds. One call to a provider can still take
 * 20 when a pass stops, and a slow provider must leave time for the next job. */
const PASS_MS = 35_000;
const JOB_MS = 10_000;

/**
 * One bounded pass of every background worker, for hosts that cannot keep a
 * process alive. The jobs lease or lock their own rows, so a pass may safely
 * overlap another pass or the long-running workers in index.ts.
 */
export async function runBackgroundJobs(jobs: Job[] = allJobs) {
  const failed: string[] = [];
  const passEnds = Date.now() + PASS_MS;
  for (const job of jobs) {
    try { await job.run(Math.min(Date.now() + JOB_MS, passEnds)); }
    catch (error) {
      // One failing worker must not starve the others.
      failed.push(job.name);
      console.error(`Background job failed: ${job.name}`, error);
    }
  }
  return { failed };
}

/**
 * When the last full pass finished, so /api/health shows whether the hourly
 * schedule still reaches the API (a wrong CRON_SECRET answers 404 and nothing
 * else would say so). It is one row of the rate-limit table, whose `resetAt`
 * is kept a week past the pass, which also keeps the hourly cleanup off it.
 */
const PASS_NAMESPACE = 'background-pass';
// The table takes only digests as keys.
const PASS_KEY = createHash('sha256').update('courtly:last-full-pass').digest('hex');
const PASS_KEPT_MS = 7 * 24 * 60 * 60_000;
export async function recordFullPass(failed: string[]) {
  try {
    await prisma.$executeRaw`
      INSERT INTO "RateLimitCounter" ("namespace", "keyHash", "hits", "resetAt")
      VALUES (${PASS_NAMESPACE}, ${PASS_KEY}, 1, CURRENT_TIMESTAMP + (${PASS_KEPT_MS}::BIGINT * INTERVAL '1 millisecond'))
      ON CONFLICT ("namespace", "keyHash") DO UPDATE SET "hits" = "RateLimitCounter"."hits" + 1, "resetAt" = EXCLUDED."resetAt"`;
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: failed.length ? 'warn' : 'info', event: 'background_pass_completed', failed }));
  } catch (error) { console.error('Could not record the background pass', error); }
}
/** When the last full pass finished, or null when none has in the past week. */
export async function lastFullPassAt(db: Pick<typeof prisma, '$queryRaw'> = prisma) {
  const [row] = await db.$queryRaw<Array<{ resetAt: Date }>>`SELECT "resetAt" FROM "RateLimitCounter" WHERE "namespace" = ${PASS_NAMESPACE} AND "keyHash" = ${PASS_KEY}`;
  return row ? new Date(row.resetAt.getTime() - PASS_KEPT_MS) : null;
}

/** Deliver work a request just queued instead of waiting for the next sweep. */
export const runPostRequestJobs = () => runBackgroundJobs(allJobs.filter(job => job.afterWrites?.()));

const FULL_PASS_EVERY_MS = 30 * 60_000;

/**
 * Which jobs to run once a request is answered, where no timer can. A full pass
 * is due every half hour of use, because the free schedulers are late or skip
 * runs. Each instance keeps its own time: passes may overlap safely.
 */
export function jobsFollowingRequests(full = () => runBackgroundJobs(), queued = runPostRequestJobs) {
  let fullPassDue = 0;
  return ({ wrote, now = Date.now() }: { wrote: boolean; now?: number }) => {
    if (now >= fullPassDue) {
      fullPassDue = now + FULL_PASS_EVERY_MS;
      return full;
    }
    return wrote ? queued : null;
  };
}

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
    // Only the schedule stamps it: passes after visitors' requests would hide a
    // schedule that no longer reaches the API.
    await recordFullPass(failed);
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
