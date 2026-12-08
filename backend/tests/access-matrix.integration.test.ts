import type { ClubPermission } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS } from '../src/access.js';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { newPerson } from './helpers/bookings.js';
import { signedOut, signIn } from './helpers/session.js';

/**
 * Who may open every address the API has. The list of routes is read from the
 * running app, so a new route fails here until someone decides who it is for.
 */
type Agent = Awaited<ReturnType<typeof signIn>>;
type Layer = { name: string; route?: { path: string; methods: Record<string, boolean> }; regexp: RegExp; keys: Array<{ name: string }>; handle: { stack?: Layer[] } };

function mountedAt(layer: Layer) {
  if ((layer.regexp as RegExp & { fast_slash?: boolean }).fast_slash) return '';
  let key = 0;
  return layer.regexp.source.replace('^', '').replace('\\/?(?=\\/|$)', '').replace(/\(\?:\\\/\(\[\^\/\]\+\?\)\)|\\\/\(\?:\(\[\^\/\]\+\?\)\)|\(\?:\(\[\^\\\/\]\+\?\)\)/gu, () => `/:${layer.keys[key++]!.name}`).replace(/\\\//gu, '/').replace(/\/{2,}/gu, '/');
}
function routesIn(stack: Layer[], prefix = ''): string[] {
  return stack.flatMap(layer => layer.route
    ? Object.keys(layer.route.methods).map(method => `${method.toUpperCase()} ${prefix}${layer.route!.path === '/' ? '' : layer.route!.path}`)
    : layer.handle.stack ? routesIn(layer.handle.stack, prefix + mountedAt(layer)) : []);
}
const routes = routesIn((app as unknown as { _router: { stack: Layer[] } })._router.stack);


/** Who a club route is for: anyone on the team, whoever holds one of these, or
 * a rule that depends on the booking, which has its own tests. */
type Audience = 'TEAM' | 'OWN' | Array<ClubPermission | 'COACH'>;
const manage: Record<string, Audience> = {
  'GET /settings': ['SETTINGS'], 'PATCH /settings': ['SETTINGS'], 'POST /submit': ['SETTINGS'], 'GET /audit': ['SETTINGS'],
  // Coaches only for their own photo, which clubs-setup tests.
  'POST /images': ['SETTINGS', 'TEAM', 'COACH'], 'DELETE /images/:id': ['SETTINGS', 'TEAM', 'COACH'],
  'GET /my-coach-page': 'OWN', 'PATCH /my-coach-page': 'OWN',
  'GET /outlets': 'TEAM', 'POST /outlets': ['CATALOGUE'], 'PATCH /outlets/:id': ['CATALOGUE'], 'DELETE /outlets/:id': ['CATALOGUE'],
  'POST /outlets/:id/closures': ['CATALOGUE'], 'DELETE /closures/:id': ['CATALOGUE'], 'PUT /outlets/:id/map': ['CATALOGUE'],
  ...Object.fromEntries(['tiers', 'classes', 'coaching', 'packages', 'pass-plans'].flatMap(kind => [
    [`GET /${kind}`, 'TEAM'], [`POST /${kind}`, ['CATALOGUE']], [`PATCH /${kind}/:id`, ['CATALOGUE']], [`DELETE /${kind}/:id`, ['CATALOGUE']],
  ])) as Record<string, Audience>,
  'GET /coach-tiers': ['CATALOGUE'], 'POST /coach-tiers': ['CATALOGUE'], 'PUT /coach-tiers/:id': ['CATALOGUE'],
  'GET /members': ['TEAM', 'CATALOGUE', 'BOOKINGS', 'MONEY'], 'PATCH /members/:id': ['TEAM'], 'DELETE /members/:id': ['TEAM'], 'PUT /members/:id/rates': ['TEAM', 'MONEY'],
  'GET /invites': ['TEAM'], 'POST /invites': ['TEAM'], 'DELETE /invites/:id': ['TEAM'],
  'GET /coach-requests': ['TEAM'], 'POST /coach-requests/:id/accept': ['TEAM'], 'POST /coach-requests/:id/decline': ['TEAM'],
  // These show a person only what calendarBookingJson() lets them see.
  'GET /calendar': 'TEAM', 'GET /bookings/:id': 'TEAM', 'GET /today': 'TEAM', 'GET /booking-options': 'TEAM',
  'GET /live': ['BOOKINGS'], 'GET /player-search': 'OWN',
  'POST /bookings': 'OWN', 'POST /bookings/preview': 'OWN', 'PATCH /bookings/:id': 'OWN', 'POST /bookings/:id/move': 'OWN', 'GET /bookings/:id/cancel': 'OWN', 'POST /bookings/:id/cancel': 'OWN',
  'POST /places/:id/accept': 'OWN', 'POST /places/:id/decline': 'OWN', 'POST /places/:id/attendance': 'OWN',
  'POST /bookings/:id/places': ['BOOKINGS'], 'POST /places/:id/cancel': ['BOOKINGS'],
  'GET /players': ['PLAYERS'], 'POST /players': ['PLAYERS'], 'GET /players/:userId': ['PLAYERS'], 'PATCH /players/:userId': ['PLAYERS'],
  'POST /players/:userId/credits': ['PLAYERS'], 'PATCH /credit-lots/:id': ['PLAYERS'], 'GET /sellable': ['PLAYERS'], 'POST /players/:userId/sales': ['PLAYERS'],
  'GET /orders': ['MONEY'], 'GET /orders.csv': ['MONEY'], 'POST /orders/:id/refund': ['MONEY'],
  'GET /coach-pay': ['MONEY'], 'GET /coach-pay/:memberId': ['MONEY'], 'PATCH /coach-pay/:memberId/rates': ['MONEY'], 'POST /coach-pay/:memberId/payouts': ['MONEY'], 'POST /payouts/:id/reverse': ['MONEY'],
  // Connecting is the owner's alone: no permission opens it, which payment-connect tests.
  'GET /stripe': ['MONEY'], 'POST /stripe/connect': [], 'POST /stripe/switch': ['MONEY'],
};
/** No sign-in, or something else in its place: a secret, a signature, a link. */
const open = [
  'GET /api/live', 'GET /api/health', 'GET /api/metrics', 'GET /api/internal/background-jobs', 'POST /api/payments/webhooks/stripe',
  'GET /api/public/compliance', 'GET /api/public/clubs', 'GET /api/public/clubs/:slug', 'GET /api/public/clubs/:slug/classes', 'GET /api/public/clubs/:slug/coaching-slots',
  'GET /api/public/clubs/:slug/open-dates', 'GET /api/public/clubs/:slug/outlets/:outletId/table-slots', 'GET /api/public/images/:id', 'GET /api/public/invites/:token',
  'POST /api/auth/register', 'POST /api/auth/login', 'POST /api/auth/logout', 'POST /api/auth/mfa/challenge',
  'POST /api/auth/password-reset/request', 'POST /api/auth/password-reset/confirm',
  'GET /api/admin/session', 'POST /api/admin/login', 'POST /api/admin/logout',
];
const MANAGE = '/api/clubs/:slug/manage';
const isManage = (route: string) => route.includes(` ${MANAGE}/`);
const shortName = (route: string) => route.replace(MANAGE, '');
const isOperator = (route: string) => route.includes(' /api/admin/') && !open.includes(route);

let sample: SampleClub; let other: SampleClub; let ids: Record<string, string>;
beforeAll(async () => {
  [sample, other] = [await prisma.$transaction(tx => createSampleClub(tx)), await prisma.$transaction(tx => createSampleClub(tx))];
  ids = { slug: sample.club.slug, id: 'missing', userId: sample.player.id, memberId: sample.coachMember.id, token: 'missing', placeId: 'missing', orderId: 'missing', outletId: sample.outlet.id, sessionId: 'missing-session-id' };
});
afterAll(() => prisma.$disconnect());

const call = (agent: Agent | ReturnType<typeof request>, route: string) => {
  const [method, path] = route.split(' ') as [string, string];
  const url = path.replace(/:(\w+)/gu, (_, name: string) => ids[name] ?? 'missing');
  const pending = (agent as Agent)[method.toLowerCase() as 'get'](url);
  return method === 'GET' ? pending : pending.send({});
};
/** What each of these routes answered to one person. */
async function answers(agent: Parameters<typeof call>[0], list: string[]) {
  const seen: Record<string, { status: number; error?: string }> = {};
  for (const route of list) { const { status, body } = await call(agent, route); seen[route] = { status, error: body?.error }; }
  return seen;
}
const staff = async (data: { permissions?: ClubPermission[]; isCoach?: boolean; active?: boolean }, club = sample) => {
  const person = await newPerson('Team Person');
  await prisma.clubMember.create({ data: { businessId: club.club.id, userId: person.id, ...data } });
  return signIn(person);
};

describe('every route', () => {
  it('has an owner who decided who it is for', () => {
    expect(routes.filter(isManage).map(shortName).sort()).toEqual(Object.keys(manage).sort());
  });
  it('asks for a sign-in unless it is on the open list', async () => {
    const closed = routes.filter(route => !open.includes(route));
    const seen = await answers(signedOut, closed);
    // 503 is an operator console nobody has configured.
    expect(closed.filter(route => ![401, ...(isOperator(route) ? [503] : [])].includes(seen[route]!.status))).toEqual([]);
  });
  it('keeps the operator console shut to every ordinary account', async () => {
    const operator = routes.filter(isOperator);
    const seen = await answers(await signIn(sample.owner), operator);
    expect(operator.filter(route => ![401, 503].includes(seen[route]!.status))).toEqual([]);
  });
});

describe('a club’s tools', () => {
  const team = routes.filter(isManage);
  it('do not exist for a stranger, its players, another club’s owner or a former member', async () => {
    const outsiders = [await signIn(await newPerson('Stranger')), await signIn(sample.player), await signIn(other.owner), await signIn(other.player), await staff({ permissions: [...ALL_PERMISSIONS], isCoach: true, active: false })];
    for (const agent of outsiders) {
      const seen = await answers(agent, team);
      expect(team.filter(route => seen[route]!.status !== 404 || seen[route]!.error !== 'Club not found')).toEqual([]);
    }
  }, 60_000);
  it('open for exactly the permissions each was made for, whatever the club’s status', async () => {
    const guarded = team.filter(route => Array.isArray(manage[shortName(route)]));
    const people: Array<[ClubPermission | 'COACH', Agent]> = [['COACH', await staff({ isCoach: true })]];
    for (const permission of ALL_PERMISSIONS) people.push([permission, await staff({ permissions: [permission] })]);
    for (const status of ['LIVE', 'DRAFT', 'PENDING', 'SUSPENDED'] as const) {
      await prisma.business.update({ where: { id: sample.club.id }, data: { status } });
      for (const [who, agent] of people) {
        const seen = await answers(agent, guarded);
        const wrong = guarded.filter(route => (manage[shortName(route)] as string[]).includes(who) === (seen[route]!.status === 403));
        expect([status, who, wrong]).toEqual([status, who, []]);
      }
    }
    await prisma.business.update({ where: { id: sample.club.id }, data: { status: 'LIVE' } });
  }, 60_000);
  it('answer 404 to another club’s ids', async () => {
    const image = await prisma.clubImage.create({ data: { businessId: other.club.id, kind: 'GALLERY', contentType: 'image/png', bytes: new Uint8Array([1]) } });
    const invite = await prisma.clubInvite.create({ data: { businessId: other.club.id, email: 'x@y.test', isCoach: true, tokenHash: '0'.repeat(64), expiresAt: new Date(Date.now() + 60_000) } }).catch(() => ({ id: 'missing' }));
    const closure = await prisma.closure.create({ data: { outletId: other.outlet.id, startAt: new Date(), endAt: new Date(Date.now() + 60_000) } });
    const lot = await prisma.creditLot.findFirstOrThrow({ where: { businessId: other.club.id } });
    const owner = await signIn(sample.owner);
    const theirs: Array<[string, string, object]> = [
      ['patch', `/outlets/${other.outlet.id}`, { name: 'Mine' }], ['delete', `/outlets/${other.outlet.id}`, {}], ['put', `/outlets/${other.outlet.id}/map`, { floors: [{ name: 'A', width: 500, height: 500, decorations: [], tables: [] }] }],
      ['post', `/outlets/${other.outlet.id}/closures`, { startAt: '2031-01-01T00:00:00Z', endAt: '2031-01-02T00:00:00Z', reason: '' }], ['delete', `/closures/${closure.id}`, {}],
      ['patch', `/tiers/${other.tiers.normal.id}`, { name: 'X' }], ['delete', `/tiers/${other.tiers.normal.id}`, {}], ['patch', `/classes/${other.classType.id}`, { name: 'X' }], ['patch', `/coaching/${other.coachingType.id}`, { name: 'X' }],
      ['patch', `/packages/${other.package.id}`, { price: 0 }], ['delete', `/packages/${other.package.id}`, {}], ['patch', `/pass-plans/${other.passPlan.id}`, { name: 'X' }],
      ['patch', `/members/${other.coachMember.id}`, { coachBio: 'X' }], ['delete', `/members/${other.coachMember.id}`, {}], ['put', `/members/${other.coachMember.id}/rates`, { rates: [] }],
      ['put', `/members/${sample.coachMember.id}/rates`, { rates: [{ classTypeId: other.classType.id, coachingTypeId: null, coachPay: 1, price: null }] }],
      ['post', '/coaching', { name: 'X', description: '', minutes: 60, price: 1, coachPay: 1, tierId: other.tiers.normal.id }], ['post', '/pass-plans', { name: 'X', description: '', price: 1, durationDays: 1, maxBookingsPerDay: null, windows: [], tierIds: [other.tiers.normal.id] }],
      ['delete', `/images/${image.id}`, {}], ['delete', `/invites/${invite.id}`, {}], ['get', `/players/${other.player.id}`, {}], ['patch', `/players/${other.player.id}`, { notes: 'X' }],
      ['patch', `/credit-lots/${lot.id}`, { expiresAt: null }], ['get', `/coach-pay/${other.coachMember.id}`, {}], ['get', `/live?outletId=${other.outlet.id}`, {}],
    ];
    for (const [method, path, body] of theirs) {
      const response = await owner[method as 'post'](`/api/clubs/${sample.club.slug}/manage${path}`).send(method === 'get' ? undefined : body);
      expect([method, path, response.status]).toEqual([method, path, 404]);
    }
  });
});

describe('a club that is not live', () => {
  it('is not there for players, and its team still sees its page', async () => {
    const player = await signIn(sample.player); const coach = await signIn(sample.coach);
    const publicRoutes = routes.filter(route => route.includes('/api/public/clubs/:slug'));
    const playerRoutes = ['POST /api/clubs/:slug/quote', 'POST /api/clubs/:slug/bookings', 'POST /api/clubs/:slug/coaching-bundles', 'POST /api/clubs/:slug/orders', 'POST /api/clubs/:slug/passes/:passId/start',
      'GET /api/clubs/:slug/coach-request', 'POST /api/clubs/:slug/coach-request', 'DELETE /api/clubs/:slug/coach-request'];
    for (const status of ['DRAFT', 'PENDING', 'SUSPENDED'] as const) {
      await prisma.business.update({ where: { id: sample.club.id }, data: { status } });
      const seen = await answers(player, [...publicRoutes, ...playerRoutes]);
      expect(Object.entries(seen).filter(([, answer]) => answer.status !== 404)).toEqual([]);
      await request(app).get(`/api/public/clubs/${sample.club.slug}`).expect(404);
      await coach.get(`/api/public/clubs/${sample.club.slug}`).expect(200);
      expect((await request(app).get('/api/public/clubs').query({ search: sample.club.slug })).body.items).toEqual([]);
    }
    await prisma.business.update({ where: { id: sample.club.id }, data: { status: 'LIVE' } });
  });
});
