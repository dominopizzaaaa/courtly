import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { clubHour, coachingTarget, retryKey, tableTarget } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

/** Whatever is sent, the answer is a sentence and a 4xx: never a 500, and never
 * a stored value the rest of Courtly cannot use. */
type Agent = Awaited<ReturnType<typeof signIn>>;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
let sample: SampleClub; let owner: Agent; let player: Agent; let coach: Agent;
beforeAll(async () => {
  config.e2eRateLimitBypass = true;
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  [owner, player, coach] = await Promise.all([signIn(sample.owner), signIn(sample.player), signIn(sample.coach)]);
});
afterAll(async () => {
  // The operator's list shows every open request, so leave none behind.
  for (const { id } of (await player.get('/api/privacy/requests')).body.requests) await player.post(`/api/privacy/requests/${id}/cancel`).send({});
  await prisma.$disconnect();
});

const NASTY: Json[] = [null, '', 'a\0b', '\ud800', 'x'.repeat(20_000), '<script>', '2026-02-30', '+275760-09-13T00:00:00.000Z', -1, 0.5, 1e21, 2 ** 31, [], {}];

/** The same body with one value, at any depth, replaced. */
function* spoiled(body: Json): Generator<Json> {
  if (body === null || typeof body !== 'object') return;
  for (const key of Object.keys(body)) {
    const at = key as keyof typeof body;
    for (const bad of NASTY) yield (Array.isArray(body) ? body.map((item, index) => (String(index) === key ? bad : item)) : { ...body, [key]: bad }) as Json;
    for (const inner of spoiled(body[at] as Json)) yield (Array.isArray(body) ? body.map((item, index) => (String(index) === key ? inner : item)) : { ...body, [key]: inner }) as Json;
  }
}

const bodies = (): Array<[Agent, 'post' | 'patch' | 'put', string, Json]> => {
  const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
  const at = clubHour(sample, 6, 10).at; const tables = [sample.tables[1]!.id];
  const window = { weekdays: [1], startMinute: 480, endMinute: 600 };
  return [
    [player, 'post', `/api/clubs/${sample.club.slug}/quote`, { target: tableTarget(sample, at) }],
    [player, 'post', `/api/clubs/${sample.club.slug}/bookings`, { target: tableTarget(sample, at), method: 'CREDITS', expectedPrice: 1200, idempotencyKey: retryKey(), guest: { name: 'Kid', age: 8 } }],
    [player, 'post', `/api/clubs/${sample.club.slug}/quote`, { target: coachingTarget(sample, at) }],
    [player, 'post', `/api/clubs/${sample.club.slug}/orders`, { item: { kind: 'PACKAGE', packageId: sample.package.id } }],
    [player, 'patch', '/api/auth/me', { name: 'Pat Player', phone: '+65 8000 0000' }],
    [player, 'post', '/api/me/notifications/read', { ids: ['x'] }],
    [player, 'post', '/api/privacy/requests', { type: 'CORRECTION', details: 'x', correctionFields: { name: 'Pat' } }],
    [player, 'post', '/api/clubs', { name: 'Some Club' }],
    [owner, 'patch', manage('/settings'), { name: 'Club', tagline: 'a', description: 'b', brandColor: '#112233', publicEmail: 'a@b.test', publicPhone: '1', whatsapp: '+6581234567', websiteUrl: 'https://a.test', payCoachForLateCancel: true, rules: { minBookingMinutes: 60, maxBookingMinutes: 180, noticeMinutes: 0, advanceDays: 60, tableCancelHours: 72 }, business: { legalName: 'x', registrationNumber: 'y', supportEmail: 'a@b.test', supportAddress: 'z' } }],
    [owner, 'post', manage('/outlets'), { name: 'Two', address: 'x', directions: '', mapsUrl: 'https://maps.test', openingHours: [{ weekday: 1, startMinute: 480, endMinute: 600 }] }],
    [owner, 'post', manage(`/outlets/${sample.outlet.id}/closures`), { startAt: '2031-01-01T00:00:00Z', endAt: '2031-01-02T00:00:00Z', reason: 'x' }],
    [owner, 'post', manage('/tiers'), { name: 'Tier', description: '', color: '#112233', hourlyPrice: 1000, peakPrices: [{ ...window, hourlyPrice: 1200 }] }],
    [owner, 'post', manage('/classes'), { name: 'Class', description: '', level: '', ageGroup: '', minutes: 60, capacity: 4, price: 100, coachPay: 50, requiresApproval: false }],
    [owner, 'post', manage('/packages'), { name: 'Pack', description: '', category: '', price: 100, credits: 120, validityDays: 30, usableFor: ['TABLE'] }],
    [owner, 'post', manage('/pass-plans'), { name: 'Pass', description: '', price: 100, durationDays: 30, maxBookingsPerDay: 2, windows: [window], tierIds: [sample.tiers.normal.id] }],
    [owner, 'put', manage(`/members/${sample.coachMember.id}/rates`), { rates: [{ classTypeId: null, coachingTypeId: sample.coachingType.id, coachPay: 100, price: 8000 }] }],
    [owner, 'patch', manage(`/members/${sample.coachMember.id}`), { coachTitle: 'x', coachBio: 'y' }],
    [owner, 'post', manage('/invites'), { email: 'new@sample.test', isCoach: true, permissions: ['BOOKINGS'] }],
    [owner, 'post', manage('/bookings/preview'), { kind: 'TABLE', outletId: sample.outlet.id, startAt: at, tableIds: tables, weeks: 2, notes: 'x', minutes: 60, for: { userId: sample.player.id, guest: { name: 'Kid', age: 8 } }, method: 'COUNTER', price: 100 }],
    [owner, 'post', manage('/bookings'), { kind: 'BLOCK', outletId: sample.outlet.id, startAt: at, tableIds: tables, weeks: 1, notes: 'x', minutes: 60, title: 'x' }],
    [coach, 'post', manage('/bookings/preview'), { kind: 'COACHING', outletId: sample.outlet.id, startAt: at, tableIds: [], weeks: 1, notes: '', coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, for: { userId: sample.player.id }, method: 'CREDITS' }],
    [owner, 'patch', manage(`/players/${sample.player.id}`), { notes: 'x' }],
    [owner, 'post', manage(`/players/${sample.player.id}/credits`), { amount: 100, note: 'x', expiresAt: '2031-01-01T00:00:00Z', usableFor: ['TABLE'] }],
    [owner, 'post', manage(`/players/${sample.player.id}/sales`), { item: { kind: 'PACKAGE', packageId: sample.package.id }, amount: 100, note: 'x' }],
    [owner, 'post', manage(`/coach-pay/${sample.coachMember.id}/payouts`), { bookingIds: ['x'], paidAt: '2026-01-01T00:00:00Z', note: 'x' }],
  ];
};

describe('request bodies', () => {
  it('never break the server', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken: string[] = [];
    for (const [agent, method, path, body] of bodies()) for (const bad of spoiled(body)) {
      const send = () => agent[method](path).send(bad as object);
      // With this many calls the test client itself drops one now and then.
      const response = await send().catch(send);
      if (response.status >= 500 || (response.status >= 400 && typeof response.body.error !== 'string')) broken.push(`${method} ${path} ${response.status} ${JSON.stringify(bad).slice(0, 300)}`);
    }
    log.mockRestore();
    expect(broken.slice(0, 40)).toEqual([]);
  }, 300_000);
});

describe('addresses', () => {
  it('never break the server', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
    const club = `/api/public/clubs/${sample.club.slug}`;
    const queries: Array<[string, Record<string, string>]> = [
      ['/api/public/clubs', { search: 'x', cursor: '', take: '5' }], [`${club}/outlets/${sample.outlet.id}/table-slots`, { date: '2026-12-10', minutes: '60', tierId: 'x' }],
      [`${club}/open-dates`, { outletId: sample.outlet.id, minutes: '60', tierId: 'x', from: '2026-12-10', days: '3' }], [`${club}/classes`, { from: '2026-12-10', days: '3' }],
      [`${club}/coaching-slots`, { coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, outletId: sample.outlet.id, date: '2026-12-10' }],
      ['/api/me/bookings', { when: 'past', cursor: 'x', take: '5' }], ['/api/me/orders', { cursor: 'x', take: '5' }], ['/api/me/notifications', { cursor: 'x', take: '5' }], ['/api/privacy/requests', { cursor: 'x', limit: '5' }],
      [manage('/calendar'), { from: '2026-12-10', to: '2026-12-11', outletId: 'x', memberId: 'x' }], [manage('/live'), { outletId: 'x' }], [manage('/player-search'), { q: 'pat', price: '100', use: 'TABLE' }],
      [manage('/players'), { search: 'pat', cursor: 'x', take: '5' }], [manage('/orders'), { search: 'pat', from: '2026-12-01', to: '2026-12-31', status: 'PAID', cursor: 'x' }], [manage('/orders.csv'), { search: 'x', from: '2026-12-01', to: '2026-12-31' }],
      [manage('/audit'), { cursor: 'x', take: '5' }], [`/api/clubs/${sample.club.slug}/wallet/history`, { cursor: 'x', take: '5' }],
    ];
    const bad = ['', '\u0000', '\ud800', 'x'.repeat(3000), '9999-99-99', '2026-02-30', '-1', '1e9', 'NaN', '999999999999999999999', '%', '\\'];
    const broken: string[] = [];
    const ask = async (url: string) => { const response = await owner.get(url).catch(() => owner.get(url)); if (response.status >= 500) broken.push(`${response.status} ${decodeURIComponent(url).slice(0, 200)}`); };
    for (const [path, query] of queries) {
      for (const key of Object.keys(query)) for (const value of bad) await ask(`${path}?${new URLSearchParams({ ...query, [key]: value })}`);
      for (const key of Object.keys(query)) await ask(`${path}?${new URLSearchParams(query)}&${key}=1&${key}[a]=2`);
    }
    for (const path of ['/api/public/clubs/@', '/api/public/images/@', '/api/public/invites/@', '/api/me/bookings/@', '/api/me/orders/@', '/api/me/receipts/@', manage('/bookings/@'), manage('/players/@'), manage('/coach-pay/@'), `${club}/outlets/@/table-slots?date=2026-12-10&minutes=60`]) {
      for (const value of ['%00', 'a%00b', '%ED%A0%80', '%zz', 'x'.repeat(3000), '..%2f..', '%27']) { const response = await owner.get(path.replace('@', value)); if (response.status >= 500) broken.push(`${response.status} ${path} ${value.slice(0, 20)}`); }
    }
    log.mockRestore();
    expect(broken).toEqual([]);
  }, 120_000);
});
