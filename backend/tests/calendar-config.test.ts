import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import request from 'supertest';

/** Configuration is read once from the environment, so each case loads the
 * modules again with its own. Health uses the test database. */
const testEnvironment = [
  'GOOGLE_CALENDAR_CLIENT_ID', 'GOOGLE_CALENDAR_CLIENT_SECRET', 'GOOGLE_CALENDAR_REDIRECT_URI', 'CALENDAR_TOKEN_ENCRYPTION_KEYS', 'CALENDAR_TOKEN_ACTIVE_KEY_ID',
  'ACCOUNT_SECURITY_KEYS', 'ACCOUNT_SECURITY_ACTIVE_KEY_ID', 'EMAIL_PROVIDER', 'EMAIL_FROM_ADDRESS', 'EMAIL_API_KEY',
] as const;
type Environment = Partial<Record<(typeof testEnvironment)[number], string>>;
const originalEnvironment = Object.fromEntries(testEnvironment.map(name => [name, process.env[name]]));
const calendarEnvironment = {
  GOOGLE_CALENDAR_CLIENT_ID: 'calendar-client-id', GOOGLE_CALENDAR_CLIENT_SECRET: 'calendar-client-secret',
  GOOGLE_CALENDAR_REDIRECT_URI: 'https://courtly.example.com/api/calendar/google/callback',
  CALENDAR_TOKEN_ENCRYPTION_KEYS: `v1:${Buffer.alloc(32, 7).toString('base64')}`, CALENDAR_TOKEN_ACTIVE_KEY_ID: 'v1',
};

function use(environment: Environment) {
  for (const name of testEnvironment) delete process.env[name];
  Object.assign(process.env, environment);
  vi.resetModules();
}
const loadConfig = async (overrides: Environment = {}) => { use({ ...calendarEnvironment, ...overrides }); return (await import('../src/config.js')).config; };
const loadApp = async (environment: Environment) => { use(environment); return { ...await import('../src/app.js'), ...await import('../src/db.js') }; };

afterEach(() => {
  vi.restoreAllMocks();
  for (const name of testEnvironment) {
    const original = originalEnvironment[name];
    if (original === undefined) delete process.env[name]; else process.env[name] = original;
  }
  vi.resetModules();
});

describe('Google Calendar configuration', () => {
  it('trusts busy times for longer than the schedule can leave them unrefreshed', async () => {
    const { googleCalendar } = await loadConfig();
    // Nothing refreshes between passes, and on a quiet site the only passes are
    // the hourly ones, each of which the host may start at any minute of its hour.
    const crons = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).crons.map((cron: { schedule: string }) => cron.schedule);
    expect(crons).toEqual(Array.from({ length: 24 }, (_, hour) => `0 ${hour} * * *`));
    const longestGapMinutes = 2 * 60;
    expect(googleCalendar.busyCacheMinutes).toBeGreaterThanOrEqual(longestGapMinutes + googleCalendar.busyRefreshMinutes);
    // With visitors it is still read again every few minutes.
    expect(googleCalendar.busyRefreshMinutes).toBeLessThanOrEqual(15);
  });
  it('enables the capability only for a complete OAuth client and valid active 32-byte key', async () => {
    const config = await loadConfig();
    expect(config.googleCalendar.enabled).toBe(true);
    expect(config.googleCalendar.activeKeyId).toBe('v1');
    expect(config.googleCalendar.keys.get('v1')).toHaveLength(32);
  });
  it.each([
    ['a missing OAuth value', { GOOGLE_CALENDAR_CLIENT_SECRET: '' }],
    ['an invalid redirect URI', { GOOGLE_CALENDAR_REDIRECT_URI: 'javascript:alert(1)' }],
    ['a non-loopback HTTP redirect', { GOOGLE_CALENDAR_REDIRECT_URI: 'http://courtly.example.com/callback' }],
    ['a malformed keyring entry', { CALENDAR_TOKEN_ENCRYPTION_KEYS: 'v1:not-base64' }],
    ['a key with the wrong decoded length', { CALENDAR_TOKEN_ENCRYPTION_KEYS: `v1:${Buffer.alloc(31).toString('base64')}` }],
    ['an active key absent from the keyring', { CALENDAR_TOKEN_ACTIVE_KEY_ID: 'v2' }],
  ])('keeps the capability disabled for %s', async (_label, overrides) => {
    expect((await loadConfig(overrides)).googleCalendar.enabled).toBe(false);
  });
  it.each([
    ['configured', calendarEnvironment], ['disabled', { ...calendarEnvironment, GOOGLE_CALENDAR_CLIENT_SECRET: '' }],
  ] as const)('reports only the public %s capability through health', async (capability, environment) => {
    const { app, prisma } = await loadApp(environment);
    const response = await request(app).get('/api/health').expect(200);
    expect(response.body).toMatchObject({ schema: 'ready', capabilities: { googleCalendar: capability } });
    expect(JSON.stringify(response.body)).not.toContain('calendar-client-secret');
    expect(JSON.stringify(response.body)).not.toContain(calendarEnvironment.CALENDAR_TOKEN_ENCRYPTION_KEYS);
    await prisma.$disconnect();
  });
  it('reports a database that is behind as unavailable', async () => {
    const { app, prisma } = await loadApp(calendarEnvironment);
    vi.spyOn(prisma, '$queryRaw').mockResolvedValueOnce([]);
    const response = await request(app).get('/api/health').expect(503);
    expect(response.body).toEqual({ error: 'Database schema is out of date. Run pending migrations.', schema: 'out-of-date' });
    await prisma.$disconnect();
  });
});
