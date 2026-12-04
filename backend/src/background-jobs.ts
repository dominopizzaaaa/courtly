import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { runCalendarWorkerOnce } from './calendar-sync.js';
import { sendDueSessionReminders } from './chat.js';
import { config } from './config.js';
import { createEmailProvider } from './email-provider.js';
import { processOutboundDeliveries } from './outbound-worker.js';
import { sendPackageAlerts } from './package-activity.js';
import { sweepStripePayments } from './payments/sweep.js';
import { sweepWaitlists } from './waitlist.js';

export function outboundWorkerOptions() {
  return {
    provider: createEmailProvider({ mode: config.email.mode, apiKey: config.email.apiKey }),
    from: { email: config.email.fromAddress || 'disabled@courtly.invalid', name: config.email.fromName },
    ...(config.email.replyTo ? { replyTo: config.email.replyTo } : {}),
  };
}

type Job = { name: string; run: () => Promise<unknown> };

// Email runs last so anything the earlier sweeps queued leaves in this pass.
const sweepJobs: Job[] = [
  { name: 'calendar', run: () => runCalendarWorkerOnce() },
  { name: 'chat-reminders', run: () => sendDueSessionReminders() },
  { name: 'waitlists', run: () => sweepWaitlists() },
  { name: 'package-alerts', run: () => sendPackageAlerts() },
  { name: 'stripe-payments', run: () => sweepStripePayments() },
  { name: 'email', run: () => processOutboundDeliveries(outboundWorkerOptions()) },
];

/**
 * One bounded pass of every background worker, for hosts that cannot keep a
 * process alive. The jobs lease or lock their own rows, so a pass may safely
 * overlap another pass or the long-running workers in index.ts.
 */
export async function runBackgroundJobs(jobs: Job[] = sweepJobs) {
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
export async function runPostRequestJobs() {
  const jobs: Job[] = [];
  if (config.googleCalendar.enabled) jobs.push(sweepJobs.find(job => job.name === 'calendar')!);
  // Cancelling a class is a write, so this also closes its open checkout.
  if (config.payments.mode === 'stripe') jobs.push(sweepJobs.find(job => job.name === 'stripe-payments')!);
  if (config.email.enabled) jobs.push(sweepJobs.find(job => job.name === 'email')!);
  return runBackgroundJobs(jobs);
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
    res.status(failed.length ? 500 : 200).json({ ok: !failed.length, failed });
  };
}
