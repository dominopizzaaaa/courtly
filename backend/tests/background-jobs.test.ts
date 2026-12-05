import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { backgroundJobsHandler, jobsFollowingRequests, runBackgroundJobs } from '../src/background-jobs.js';

const secret = 'a'.repeat(40);
function server(configured: string, run = vi.fn(async () => ({ failed: [] as string[] }))) {
  const app = express();
  app.get('/jobs', backgroundJobsHandler(configured, run));
  return { app, run };
}

describe('background jobs', () => {
  it('follows requests with a full pass every half hour and queued work after writes', () => {
    const full = vi.fn(); const queued = vi.fn();
    const after = jobsFollowingRequests(full, queued);
    const start = Date.now(); const halfHour = 30 * 60_000;
    expect(after({ wrote: false, now: start })).toBe(full);
    expect(after({ wrote: false, now: start + 1 })).toBeNull();
    expect(after({ wrote: true, now: start + 1 })).toBe(queued);
    expect(after({ wrote: true, now: start + halfHour })).toBe(full);
    expect(after({ wrote: false, now: start + 2 * halfHour - 1 })).toBeNull();
  });

  it('stays hidden without the exact configured bearer', async () => {
    const { app, run } = server(secret);
    expect((await request(app).get('/jobs')).status).toBe(404);
    expect((await request(app).get('/jobs').set('Authorization', `Bearer ${'b'.repeat(40)}`)).status).toBe(404);
    expect((await request(app).get('/jobs').set('Authorization', 'Bearer x')).status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });

  it('cannot be opened by an empty bearer when no secret is configured', async () => {
    const { app, run } = server('');
    expect((await request(app).get('/jobs').set('Authorization', 'Bearer ')).status).toBe(404);
    expect((await request(app).get('/jobs')).status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs one pass and reports a failed job to the scheduler', async () => {
    const ok = server(secret);
    const good = await request(ok.app).get('/jobs').set('Authorization', `Bearer ${secret}`);
    expect([good.status, good.body]).toEqual([200, { ok: true, failed: [] }]);
    const bad = server(secret, vi.fn(async () => ({ failed: ['email'] })));
    expect((await request(bad.app).get('/jobs').set('Authorization', `Bearer ${secret}`)).status).toBe(500);
  });

  it('gives a slow provider its share of the pass and the next job the rest', async () => {
    vi.useFakeTimers();
    const given: number[] = [];
    const slow = { name: 'slow', run: async (until: number) => { given.push(until - Date.now()); vi.setSystemTime(until + 5000); } };
    await runBackgroundJobs([slow, slow, slow, slow]);
    vi.useRealTimers();
    expect(given).toEqual([10_000, 10_000, 5000, -5000]);
  });

  it('sends email first, so a slow provider job that overruns cannot keep a confirmation waiting', async () => {
    const { allJobs } = await import('../src/background-jobs.js');
    const { config } = await import('../src/config.js');
    const enabled = config.email.enabled;
    config.email.enabled = true;
    try {
      const afterWrites = allJobs.filter(job => job.afterWrites?.()).map(job => job.name);
      expect(afterWrites[0]).toBe('email');
      expect(afterWrites.at(-1)).toBe('email (again)');
      expect([allJobs[0]!.name, allJobs.at(-1)!.name]).toEqual(['email', 'email (again)']);
    } finally { config.email.enabled = enabled; }
    // Two provider jobs that each overrun by a whole call still leave email its share, because it went first.
    vi.useFakeTimers();
    const given: Record<string, number> = {};
    const overrun = (name: string) => ({ name, run: async (until: number) => { given[name] = until - Date.now(); vi.setSystemTime(until + 20_000); } });
    await runBackgroundJobs([overrun('email'), overrun('calendar'), overrun('stripe')]);
    vi.useRealTimers();
    expect(given.email).toBe(10_000);
  });

  it('continues past a failing job', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const last = vi.fn(async () => {});
    await expect(runBackgroundJobs([
      { name: 'first', run: async () => { throw new Error('boom'); } }, { name: 'last', run: last },
    ])).resolves.toEqual({ failed: ['first'] });
    expect(last).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
