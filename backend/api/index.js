// Vercel entry point. `npm start` (src/index.ts) remains the entry point for
// hosts that keep a process alive and run the workers on timers.
import { waitUntil } from '@vercel/functions';
import { app } from '../dist/app.js';
import { jobsFollowingRequests } from '../dist/background-jobs.js';
import { prisma } from '../dist/db.js';
import { assertSchemaReady } from '../dist/schema-health.js';
import { logClosedOptionalGates } from '../dist/startup-gates.js';

// Once per instance, so the host's logs say which features are switched off.
logClosedOptionalGates();

const jobsAfter = jobsFollowingRequests();
// Monitoring must not wake the database, and the scheduled pass is a full one already.
const unattended = new Set(['/api/live', '/api/health', '/api/internal/background-jobs']);

// Checked once per instance. A failure is not cached, so a brief database
// outage during a cold start does not poison the instance.
let schemaReady;
function ensureSchema() {
  schemaReady ??= assertSchemaReady(prisma).catch(error => { schemaReady = undefined; throw error; });
  return schemaReady;
}

export default async function handler(req, res) {
  const path = (req.url || '').split('?')[0];
  if (path !== '/api/live' && path !== '/api/health') {
    try { await ensureSchema(); }
    catch (error) {
      console.error('Courtly API is not ready', error);
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Courtly is temporarily unavailable. Please try again shortly.' }));
      return;
    }
  }
  // Writes may queue email or calendar work in their own transaction. Deliver
  // it after the response; a later full pass retries anything missed. Coming
  // back from Google is a GET that connects a calendar, so it counts as one.
  const writes = !['GET', 'HEAD', 'OPTIONS'].includes(req.method || 'GET') || path === '/api/calendar/google/callback';
  if (!unattended.has(path)) {
    waitUntil(new Promise(resolve => {
      res.once('close', () => {
        const run = jobsAfter({ wrote: writes && res.statusCode < 400 });
        if (run) void run().finally(resolve);
        else resolve();
      });
    }));
  }
  app(req, res);
}
