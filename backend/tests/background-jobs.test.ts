import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { backgroundJobsHandler, runBackgroundJobs } from '../src/background-jobs.js';

const secret = 'a'.repeat(40);
function server(configured: string, run = vi.fn(async () => ({ failed: [] as string[] }))) {
  const app = express();
  app.get('/jobs', backgroundJobsHandler(configured, run));
  return { app, run };
}

describe('background jobs', () => {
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
