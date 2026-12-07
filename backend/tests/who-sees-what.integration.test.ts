import type { ClubPermission } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditItem, CalendarBooking } from '../src/contract.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { clubHour, newPerson } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

/** People's details, balances and pay stay with those whose work needs them. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let coach: Agent;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  [owner, coach] = await Promise.all([signIn(sample.owner), signIn(sample.coach)]);
});
afterAll(() => prisma.$disconnect());
const manage = (path: string, slug = sample.club.slug) => `/api/clubs/${slug}/manage${path}`;
const staff = async (...permissions: ClubPermission[]) => {
  const person = await newPerson('Team Person');
  await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: person.id, permissions } });
  return signIn(person);
};

describe('an email address', () => {
  it('tells the maker of a new club nothing about the person behind it', async () => {
    const nosy = await signIn(await newPerson('Nosy Person'));
    const { slug } = (await nosy.post('/api/clubs').send({ name: 'Just Looking' }).expect(201)).body;
    const known = await nosy.post(manage('/players', slug)).send({ email: sample.player.email });
    const unknown = await nosy.post(manage('/players', slug)).send({ email: 'nobody@sample.test' });
    expect(JSON.stringify(known.body)).not.toContain(sample.player.phone);
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body]);
    expect(await prisma.clubPlayer.count({ where: { userId: sample.player.id, business: { slug } } })).toBe(0);
  });
  it('cannot be worked out letter by letter from the sales list', async () => {
    const sold = (await owner.post(manage(`/players/${sample.player.id}/sales`)).send({ item: { kind: 'PACKAGE', packageId: sample.package.id }, amount: 12_000, note: '' }).expect(201)).body;
    const money = await staff('MONEY');
    const search = async (agent: Agent, text: string) => (await agent.get(manage('/orders')).query({ search: text }).expect(200)).body.items.map((row: { id: string }) => row.id);
    const orderId = sold.orders[0].id;
    expect(await search(money, 'pat pla')).toContain(orderId);
    expect(await search(money, sample.player.email)).toContain(orderId);
    expect(await search(money, sample.player.email.slice(0, -3))).not.toContain(orderId);
  });
  it('cannot be worked out letter by letter from the booking desk’s player search', async () => {
    // "pat.player.<random>@sample.test": the start of the address is not in the name.
    const start = sample.player.email.slice(0, sample.player.email.indexOf('@'));
    expect('Pat Player'.toLowerCase()).not.toContain(start);
    const found = async (agent: Agent, q: string) => (await agent.get(manage('/player-search')).query({ q }).expect(200)).body.map((row: { userId: string }) => row.userId);
    const desk = await staff('BOOKINGS');
    expect(await found(desk, 'pat pl')).toEqual([sample.player.id]);
    expect(await found(desk, start)).toEqual([]);
    expect(await found(desk, sample.player.email.slice(3))).toEqual([]);
    expect(await found(desk, sample.player.email.toUpperCase())).toEqual([sample.player.id]);
    // Someone who sees emails on the Players page anyway may search by part of one.
    expect(await found(await staff('BOOKINGS', 'PLAYERS'), start)).toEqual([sample.player.id]);
    expect(await found(owner, start)).toEqual([sample.player.id]);
  });
});

describe('the club’s history', () => {
  it('shows each person the part their access covers', async () => {
    await owner.post(manage(`/players/${sample.player.id}/credits`)).send({ amount: 500, note: 'Lost racket' }).expect(200);
    await owner.post(manage('/invites')).send({ email: 'secret.hire@sample.test', isCoach: true, permissions: [] }).expect(201);
    await owner.post(manage('/bookings')).send({ kind: 'TABLE', outletId: sample.outlet.id, startAt: clubHour(sample, 3, 10).at, tableIds: [sample.tables[0]!.id], weeks: 1, notes: '', minutes: 60, for: { walkIn: 'Wendy Walkin' }, method: 'FREE' }).expect(201);
    await owner.patch(manage('/settings')).send({ tagline: 'New line' }).expect(200);
    const seen = async (agent: Agent) => ((await agent.get(manage('/audit')).query({ take: 100 }).expect(200)).body.items as AuditItem[]).map(item => item.summary).join('\n');
    const all = await seen(owner);
    for (const part of ['Lost racket', 'secret.hire@', 'Wendy Walkin', 'short line']) expect(all).toContain(part);
    const page = await seen(await staff('SETTINGS'));
    expect(page).toContain('short line');
    for (const part of ['Lost racket', 'secret.hire@', 'Wendy Walkin', 'Pat Player']) expect(page).not.toContain(part);
    expect(await seen(await staff('SETTINGS', 'PLAYERS'))).toContain('Lost racket');
    expect(await seen(await staff('SETTINGS', 'TEAM'))).toContain('secret.hire@');
  });
});

describe('a coach without the booking desk', () => {
  const lesson = (extra: object = {}) => ({ kind: 'COACHING', outletId: sample.outlet.id, tableIds: [], weeks: 1, notes: '', coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, for: { userId: sample.player.id }, method: 'CREDITS', startAt: clubHour(sample, 4, 10).at, ...extra });
  it('cannot take the whole hall or stretch a session over days', async () => {
    const all = sample.tables.map(table => table.id);
    expect((await coach.post(manage('/bookings')).send(lesson({ tableIds: all }))).status).toBe(403);
    const [session] = (await coach.post(manage('/bookings')).send(lesson({ tableIds: all.slice(0, 1) })).expect(201)).body.bookings as CalendarBooking[];
    const move = (body: object) => coach.post(manage(`/bookings/${session!.id}/move`)).send({ startAt: session!.startAt, tableIds: all.slice(0, 1), series: false, ...body });
    expect((await move({ tableIds: all })).status).toBe(403);
    expect((await move({ minutes: 60 * 24 * 10 })).status).toBe(403);
    // Pay counts once a session has ended, so nobody moves one back in time.
    expect((await move({ startAt: clubHour(sample, -9, 10).at })).status).toBe(400);
    expect((await move({ startAt: clubHour(sample, 4, 15).at })).status).toBe(200);
  });
});
