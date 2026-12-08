import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { config, production, skipRateLimits } from './config.js';
import { authRouter, requireAuth } from './auth.js';
import { requireTeam } from './access.js';
import { accountSecurityPublicRouter, accountSecurityRouter } from './account-security.js';
import { adminRouter } from './admin.js';
import { backgroundJobsHandler, lastFullPassAt } from './background-jobs.js';
import { bookingsAccountRouter, bookingsPublicRouter, bookingsTeamRouter } from './bookings/routes.js';
import { calendarRouter } from './calendar.js';
import { isImageUpload } from './clubs/images.js';
import { clubsAccountRouter, clubsPublicRouter, clubsTeamRouter } from './clubs/routes.js';
import { isTransactionConflict, isTransactionTimeout, prisma } from './db.js';
import { HttpError, refuseUnstorableText } from './http.js';
import { moneyAccountRouter, moneyPublicRouter, moneyTeamRouter } from './money/routes.js';
import { notificationsRouter } from './notifications-routes.js';
import { logUnexpectedRequestError, metricsHandler, requestObservability } from './observability.js';
import { liveCheckoutBlockReasons } from './payments/compliance.js';
import { stripeWebhookHandler } from './payments/webhook-route.js';
import { privacyAdminRouter, privacyPublicRouter, privacyRouter } from './privacy.js';
import { sharedRateLimit } from './rate-limit.js';
import { inspectSchema } from './schema-health.js';
import './validation-words.js';

export const app = express();
app.disable('x-powered-by');
if (production) app.set('trust proxy', 1);
app.use(requestObservability({ enabled: config.observability.httpLogging }));
app.use(helmet());
app.use(cors({ credentials: true, origin(origin, cb) { cb(null, !origin || config.origins.includes(origin)); } }));
// Liveness is deliberately independent of PostgreSQL and the worker loops.
// Readiness remains /api/health, which checks the database schema contract.
app.get('/api/live', (_req, res) => res.set('Cache-Control', 'no-store').json({ ok: true, service: 'courtly' }));
// Stripe signs the exact bytes, so its webhook comes before the JSON parser.
// Club image uploads are raw too. Every parser refuses compressed bodies.
app.post('/api/payments/webhooks/stripe', express.raw({ type: 'application/json', limit: '256kb', inflate: false }), stripeWebhookHandler);
app.use(express.json({ limit: '100kb', inflate: false }));
app.use(cookieParser());
app.use('/api', sharedRateLimit({
  name: 'api-global',
  // Preserve health and ordinary API availability during a database incident;
  // narrower authentication and mutation policies below remain fail-closed.
  failureMode: 'open',
  windowMs: 60_000, limit: 600, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: req => skipRateLimits() || ['/health', '/live', '/metrics'].includes(req.path),
  message: { error: 'Too many requests. Please slow down.' },
}));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('origin');
    const sameOrigin = `${req.protocol}://${req.get('host')}`;
    if (origin && origin !== sameOrigin && !config.origins.includes(origin)) return next(new HttpError(403, 'Request origin is not allowed'));
    if (!req.is('application/json') && Number(req.get('content-length') || 0) > 0 && !isImageUpload(req.method, req.path, req.get('content-type'))) return next(new HttpError(415, 'Use application/json'));
    if (req.get('sec-fetch-site') === 'cross-site' && !origin) return next(new HttpError(403, 'Cross-site requests are not allowed'));
  }
  next();
});
app.use('/api', refuseUnstorableText);
app.get('/api/metrics', metricsHandler(config.observability.metricsToken));
// Serverless hosts call this on a schedule; see background-jobs.ts.
app.get('/api/internal/background-jobs', backgroundJobsHandler(config.cronSecret));
app.get('/api/health', async (_req, res) => {
  try {
    // Health already reads the database for the schema, so the last background
    // pass costs no extra wake-up. /api/live is the check that never touches it.
    const [schema, lastPass] = await Promise.all([inspectSchema(prisma), lastFullPassAt(prisma)]);
    if (!schema.ready) {
      res.status(503).json({ error: 'Database schema is out of date. Run pending migrations.', schema: 'out-of-date' });
      return;
    }
    res.json({
      ok: true, service: 'courtly', database: 'connected', schema: 'ready',
      capabilities: {
        coachTiers: true,
        hourlyCoaching: true,
        payments: config.payments.mode !== 'stripe' ? config.payments.mode
          : liveCheckoutBlockReasons().length ? 'stripe-blocked'
            : config.payments.publishableKey.startsWith('pk_live_') ? 'stripe-live' : 'stripe-test',
        transactionalEmail: config.email.enabled ? 'configured' : 'disabled',
        accountSecurity: !config.accountSecurityKeys.enabled ? 'disabled' : config.email.enabled ? 'configured' : 'recovery-disabled',
        googleCalendar: config.googleCalendar.enabled ? 'configured' : 'disabled',
      },
      // Hourly at most when the schedule works; older means it does not reach us.
      backgroundJobs: { lastFullPassAt: lastPass?.toISOString() ?? null },
    });
  }
  catch { res.status(503).json({ error: 'Database is unavailable' }); }
});
// Order matters: public, then signed-in, then the club team.
app.use('/api/public', privacyPublicRouter, clubsPublicRouter, bookingsPublicRouter, moneyPublicRouter);
app.use('/api/auth', authRouter, accountSecurityPublicRouter);
app.use('/api', adminRouter, privacyAdminRouter);
app.use('/api', requireAuth);
app.use('/api/privacy', privacyRouter);
app.use('/api/account/security', accountSecurityRouter);
app.use('/api/calendar', calendarRouter);
app.use('/api/me/notifications', notificationsRouter);
app.use('/api/clubs/:slug/manage', requireTeam, clubsTeamRouter, bookingsTeamRouter, moneyTeamRouter);
app.use('/api', clubsAccountRouter, bookingsAccountRouter, moneyAccountRouter);
app.use((_req, _res, next) => next(new HttpError(404, 'Route not found')));
const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof HttpError) { res.status(error.status).json({ error: error.message, ...error.details }); return; }
  if (error instanceof ZodError) { res.status(400).json({ error: error.issues[0]?.message || 'Invalid input', issues: error.flatten() }); return; }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') { res.status(409).json({ error: 'That already exists. Please use a different name or number.' }); return; }
    // The booking constraints in the database refused an overlap.
    if (/BookingTable_no_overlap|Booking_coach_no_overlap/.test(error.message)) { res.status(409).json({ error: 'That time was just taken. Please pick another.', code: 'SLOT_TAKEN' }); return; }
    if (['P2025', 'P2003'].includes(error.code)) { res.status(400).json({ error: 'Record not found or still in use by another record' }); return; }
  }
  if (isTransactionConflict(error)) { res.status(409).json({ error: 'Another update occurred at the same time. Please try again.' }); return; }
  if (error instanceof Prisma.PrismaClientUnknownRequestError && /_no_overlap/.test(error.message)) {
    res.status(409).json({ error: 'That time was just taken. Please pick another.', code: 'SLOT_TAKEN' }); return;
  }
  if (isTransactionTimeout(error)) {
    // Still logged: a burst of these means the database is slow or saturated.
    logUnexpectedRequestError(error, req);
    res.status(503).set('Retry-After', '5').json({
      error: 'This is taking longer than usual. Please try again in a moment.', code: 'TRY_AGAIN',
    });
    return;
  }
  if (error instanceof SyntaxError && 'body' in error) { res.status(400).json({ error: 'Invalid JSON request body' }); return; }
  // A body larger than the parser accepts is the caller sending too much, not
  // this service failing. Reporting it as a server error would both mislead
  // the caller and raise a fault alert for someone else's oversized request.
  if (error instanceof Error && (error as { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: 'Request body is too large' }); return;
  }
  if (error instanceof Error && (error as { type?: string }).type === 'encoding.unsupported') {
    res.status(415).json({ error: 'Send the request body uncompressed' }); return;
  }
  logUnexpectedRequestError(error, req);
  res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
};
app.use(errorHandler);
