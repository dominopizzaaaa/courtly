import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { generateTotpCode } from '../src/account-security-crypto.js';
import { config } from '../src/config.js';
import type { ClubSettings } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createPerson, createSampleClub, type SampleClub } from '../src/sample-club.js';
import { signIn } from './helpers/session.js';

type Agent = Awaited<ReturnType<typeof signIn>>;
const newPerson = (name: string) => prisma.$transaction(tx => createPerson(tx, name));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const webp = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64');
const everyDay = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, startMinute: 540, endMinute: 1320 }));
const outletInput = { name: 'Toa Payoh', address: '1 Lorong 1', directions: '', mapsUrl: '', openingHours: [] as typeof everyDay };
const keys = (settings: ClubSettings, done: boolean) => settings.checklist.filter(item => item.done === done).map(item => item.key);

let sample: SampleClub;
beforeAll(async () => { sample = await prisma.$transaction(tx => createSampleClub(tx)); });
afterAll(() => prisma.$disconnect());

describe('a new club', () => {
  const clubName = `Toa Payoh T.T. ${randomBytes(3).toString('hex')}`;
  let owner: Agent; let slug: string; let base: string;
  const originalOperators = { adminOperators: config.adminOperators, secret: config.adminSessionSecret, configured: config.adminSessionSecretConfigured };
  afterAll(() => Object.assign(config, { adminOperators: originalOperators.adminOperators, adminSessionSecret: originalOperators.secret, adminSessionSecretConfigured: originalOperators.configured }));

  it('belongs to the person who made it and has its own address', async () => {
    expect((await request(app).post('/api/clubs').send({ name: clubName })).status).toBe(401);
    owner = await signIn(await newPerson('New Owner'));
    const created = await owner.post('/api/clubs').send({ name: clubName });
    expect(created.status).toBe(201);
    slug = created.body.slug; base = `/api/clubs/${slug}/manage`;
    expect(slug).toBe(clubName.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    expect((await owner.get('/api/auth/me')).body.clubs).toEqual([expect.objectContaining({ slug, isOwner: true, status: 'DRAFT' })]);
    expect((await owner.post('/api/clubs').send({ name: clubName })).body.slug).toBe(`${slug}-2`);
    for (const [name, shape] of [['Admin', /^admin-table-tennis/], ['乒乓球', /^club-[0-9a-f]{6}$/]] as const) {
      expect((await owner.post('/api/clubs').send({ name })).body.slug).toMatch(shape);
    }
  });

  it('is invisible to the public until it is live', async () => {
    expect((await request(app).get(`/api/public/clubs/${slug}`)).status).toBe(404);
    expect((await (await signIn(sample.player)).get(`/api/public/clubs/${slug}`)).status).toBe(404);
    expect((await request(app).get(`/api/public/clubs?search=${encodeURIComponent(clubName)}`)).body.items).toEqual([]);
    // Its own team can look at the page first.
    expect((await owner.get(`/api/public/clubs/${slug}`)).body).toMatchObject({ status: 'DRAFT', name: clubName });
  });

  it('needs a confirmed email, where Courtly can send one', async () => {
    const person = await createPerson(prisma, 'Not Confirmed');
    await prisma.user.update({ where: { id: person.id }, data: { emailVerifiedAt: null } });
    const agent = await signIn(person); const before = config.email.enabled;
    config.email.enabled = true;
    const refused = await agent.post('/api/clubs').send({ name: 'Early Club' });
    config.email.enabled = before;
    expect([refused.status, refused.body.code]).toEqual([403, 'EMAIL_VERIFICATION_REQUIRED']);
  });
  it('publishes directly once everything needed is there', async () => {
    const settings: ClubSettings = (await owner.get(`${base}/settings`)).body;
    expect(keys(settings, true)).toEqual([]);
    const early = await owner.post(`${base}/submit`).send({});
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/add your address, set opening hours/);

    const outlet = (await owner.post(`${base}/outlets`).send(outletInput)).body;
    expect(outlet.floors).toHaveLength(1);
    expect((await owner.patch(`${base}/outlets/${outlet.id}`).send({ openingHours: everyDay })).body.openingHours).toHaveLength(7);
    const tier = (await owner.post(`${base}/tiers`).send({ name: 'Normal', description: '', color: '#2F7D5B', hourlyPrice: 1200, peakPrices: [] })).body;
    await owner.put(`${base}/outlets/${outlet.id}/map`).send({ version: outlet.mapVersion, floors: [{ ...outlet.floors[0], tables: [{ number: 1, tierId: tier.id, x: 500, y: 500, rotation: 0 }] }] }).expect(200);
    const updated = await owner.patch(`${base}/settings`).send({
      description: 'Friendly tables.', whatsapp: '8123 4567', websiteUrl: 'www.example.com',
      business: { legalName: 'Toa Payoh TT', supportEmail: 'Help@Example.com', supportAddress: '1 Lorong 1', gstRegistrationStatus: 'NOT_REGISTERED' },
    });
    expect(updated.body).toMatchObject({ whatsapp: '6581234567', websiteUrl: 'https://www.example.com/', business: { supportEmail: 'help@example.com', pricesIncludeGst: false } });
    expect(keys(updated.body, false)).toEqual(['PACKAGES', 'SELLING', 'PAYMENTS']);

    // The checklist says which outlet is not ready, and what is left of the page.
    const left = async () => ((await owner.get(`${base}/settings`)).body as ClubSettings).checklist.filter(item => item.required && !item.done).map(item => item.label);
    const second = (await owner.post(`${base}/outlets`).send({ ...outletInput, name: 'Hougang' })).body;
    await owner.patch(`${base}/settings`).send({ whatsapp: '', publicEmail: '' }).expect(200);
    expect(await left()).toEqual(['Set opening hours: Hougang', 'Set table prices and place your tables on the map: Hougang', 'Add a WhatsApp number, phone or email players can reach you on']);
    await owner.delete(`${base}/outlets/${second.id}`).expect(200);
    await owner.patch(`${base}/settings`).send({ whatsapp: '8123 4567' }).expect(200);
    expect(await left()).toEqual([]);

    const before = { email: config.email.enabled, operators: config.adminOperators };
    config.email.enabled = true; config.adminOperators = [{ id: 'op', name: 'Op', email: 'operator@sample.test', passwordHash: 'x' }] as typeof config.adminOperators;
    expect((await owner.post(`${base}/submit`).send({})).body.status).toBe('LIVE');
    config.email.enabled = before.email; config.adminOperators = before.operators;
    const told = await prisma.outboundDelivery.findFirst({ where: { recipientEmail: 'operator@sample.test' }, orderBy: { createdAt: 'desc' } });
    expect(told).toBeNull();
    expect((await prisma.business.findUniqueOrThrow({ where: { slug } })).approvedAt).not.toBeNull();
    expect((await owner.post(`${base}/submit`).send({})).status).toBe(409);
    expect((await request(app).get(`/api/public/clubs/${slug}`)).status).toBe(200);
  });

  it('lets legacy pending clubs publish, and reserves suspension restoration for operators', async () => {
    await prisma.business.update({ where: { slug }, data: { status: 'PENDING' } });
    const operator = { id: 'ops_club_test', name: 'Operator', email: 'ops.club@example.test', passwordHash: await bcrypt.hash('Courtly-operator-123', 12), totpSecret: 'JBSWY3DPEHPK3PXP' };
    Object.assign(config, { adminOperators: [operator], adminSessionSecret: Buffer.alloc(32, 7), adminSessionSecretConfigured: true });
    await prisma.rateLimitCounter.deleteMany({ where: { namespace: 'admin-login' } });
    const admin = request.agent(app);
    await admin.post('/api/admin/login').send({ email: operator.email, password: 'Courtly-operator-123', totpCode: generateTotpCode(operator.totpSecret) }).expect(200);
    expect((await admin.get('/api/admin/clubs?status=PENDING')).body).toContainEqual(expect.objectContaining({ slug, legalName: 'Toa Payoh TT', ownerName: 'New Owner', page: expect.objectContaining({ description: 'Friendly tables.', contact: expect.arrayContaining(['WhatsApp +6581234567']), addresses: ['Toa Payoh: 1 Lorong 1'] }) }));
    await admin.post(`/api/admin/clubs/${slug}/send-back`).send({}).expect(400);
    await admin.post(`/api/admin/clubs/${slug}/send-back`).send({ note: 'Please add a photo.' }).expect(200);
    expect((await owner.get(`${base}/settings`)).body).toMatchObject({ status: 'DRAFT', statusNote: 'Please add a photo.' });

    await prisma.business.update({ where: { slug }, data: { status: 'PENDING' } });
    // Its team can still change it while it waits: approving checks again.
    const [outlet] = (await owner.get(`${base}/outlets`)).body;
    await owner.patch(`${base}/outlets/${outlet.id}`).send({ openingHours: [] }).expect(200);
    const early = await owner.post(`${base}/submit`).send({});
    expect(early.status).toBe(409);
    expect(early.body.error).toContain('set opening hours');
    expect((await owner.get(`${base}/settings`)).body.status).toBe('PENDING');
    await owner.patch(`${base}/outlets/${outlet.id}`).send({ openingHours: everyDay }).expect(200);
    expect((await owner.post(`${base}/submit`).send({})).body).toMatchObject({ status: 'LIVE', statusNote: '' });
    expect((await request(app).get(`/api/public/clubs/${slug}`)).body).toMatchObject({ status: 'LIVE', onlinePayment: false, tiers: [{ name: 'Normal' }] });
    const listed = (await request(app).get(`/api/public/clubs?search=${encodeURIComponent(clubName)}`)).body.items;
    expect(listed).toEqual([expect.objectContaining({ slug, fromHourlyPrice: 1200, outlets: [{ name: 'Toa Payoh', address: '1 Lorong 1' }] })]);
    await admin.post(`/api/admin/clubs/${slug}/suspend`).send({ note: 'Checking a report.' }).expect(200);
    expect((await request(app).get(`/api/public/clubs/${slug}`)).status).toBe(404);

    await owner.post(`${base}/submit`).send({}).expect(409);
    await admin.post(`/api/admin/clubs/${slug}/approve`).send({}).expect(200);

    // Many clubs: the newest come first, the rest a page further, and any can be found.
    const stamp = randomBytes(3).toString('hex');
    await prisma.business.createMany({ data: Array.from({ length: 201 }, (_, n) => ({ slug: `many-${stamp}-${n}`, name: `Many ${stamp} ${n}`, status: 'LIVE' as const, createdAt: new Date(Date.now() - (n + 1) * 60_000) })) });
    const newest = (await admin.get('/api/admin/clubs?status=LIVE').expect(200)).body as Array<{ slug: string }>;
    expect(newest).toHaveLength(200);
    const all = [...newest];
    for (let page = newest; page.length === 200;) all.push(...(page = (await admin.get(`/api/admin/clubs?status=LIVE&after=${page.at(-1)!.slug}`).expect(200)).body));
    expect(all.filter(club => club.slug.startsWith(`many-${stamp}-`))).toHaveLength(201);
    expect(new Set(all.map(club => club.slug)).size).toBe(all.length);
    expect((await admin.get(`/api/admin/clubs?q=${encodeURIComponent(`Many ${stamp} 200`)}`).expect(200)).body).toEqual([expect.objectContaining({ slug: `many-${stamp}-200` })]);
    expect((await admin.get(`/api/admin/clubs?q=${encodeURIComponent('new.owner')}`).expect(200)).body.map((club: { slug: string }) => club.slug)).toContain(slug);
    await prisma.business.deleteMany({ where: { slug: { startsWith: `many-${stamp}-` } } });
  });
});

it('keeps what two people changed at once, and a working WhatsApp number', async () => {
  const club = await prisma.$transaction(tx => createSampleClub(tx));
  const owner = await signIn(club.owner); const path = `/api/clubs/${club.club.slug}/manage/settings`;
  const patch = (input: object) => owner.patch(path).send(input);
  await patch({ description: 'From one window', rules: { advanceDays: 30 }, business: { legalName: 'One Pte. Ltd.' }, whatsapp: '+65 8123 4567' }).expect(200);
  await patch({ tagline: 'From the other', rules: { noticeMinutes: 60 }, business: { supportAddress: '2 Other Road' } }).expect(200);
  for (const whatsapp of ['hello', '+', '00', '12']) {
    const refused = await patch({ whatsapp });
    expect([refused.status, refused.body.error]).toEqual([400, 'Enter a WhatsApp number with its country code, such as +65 8123 4567']);
  }
  expect((await owner.get(path)).body).toMatchObject({
    description: 'From one window', tagline: 'From the other', whatsapp: '6581234567', rules: { advanceDays: 30, noticeMinutes: 60 }, business: { legalName: 'One Pte. Ltd.', supportAddress: '2 Other Road' },
  });
  expect((await patch({ whatsapp: ' ' })).body.whatsapp).toBe('');
});

it('says how many bookings are still on closed days', async () => {
  const club = await prisma.$transaction(tx => createSampleClub(tx));
  const owner = await signIn(club.owner); const base = `/api/clubs/${club.club.slug}/manage`;
  const day = 86_400_000; const from = Date.now() + 10 * day; const at = (hours: number) => new Date(from + hours * 3_600_000);
  const book = (kind: 'TABLE' | 'CLASS' | 'BLOCK', start: number, status: 'ACTIVE' | 'CANCELLED' = 'ACTIVE') => prisma.booking.create({ data: {
    businessId: club.club.id, outletId: club.outlet.id, kind, startAt: at(start), endAt: at(start + 1), status, ...(status === 'CANCELLED' ? { cancelledAt: new Date() } : {}),
    ...(kind === 'CLASS' ? { classTypeId: club.classType.id, capacity: 4 } : {}),
  } });
  // Two that are on it; then before, after, cancelled and a block.
  for (const booking of [['TABLE', 1], ['CLASS', 23.5], ['TABLE', -1], ['TABLE', 24], ['TABLE', 2, 'CANCELLED'], ['BLOCK', 3]] as const) await book(...booking);
  const closed = await owner.post(`${base}/outlets/${club.outlet.id}/closures`).send({ startAt: at(0).toISOString(), endAt: at(24).toISOString(), reason: 'New floor' });
  expect(closed.status).toBe(201);
  expect(closed.body.closures).toEqual([expect.objectContaining({ reason: 'New floor', bookings: 2 })]);
  expect((await owner.get(`${base}/outlets`)).body[0].closures[0].bookings).toBe(2);
});

it('changes its web address without losing the page that did it', async () => {
  const club = await prisma.$transaction(tx => createSampleClub(tx));
  const owner = await signIn(club.owner);
  const patch = (slug: string) => owner.patch(`/api/clubs/${club.club.slug}/manage/settings`).send({ slug });
  expect((await patch('admin')).status).toBe(400);
  expect((await patch('Bad Slug!')).status).toBe(400);
  const taken = await patch(sample.club.slug);
  expect([taken.status, taken.body.error]).toEqual([409, 'Another club already uses that address. Please choose another.']);
  const next = `moved-${randomBytes(4).toString('hex')}`;
  const moved = await patch(next);
  expect(moved.body).toMatchObject({ slug: next, name: club.club.name });
  expect((await owner.get('/api/auth/me')).body.clubs[0].slug).toBe(next);
  expect((await owner.get(`/api/clubs/${next}/manage/settings`)).status).toBe(200);
  expect((await request(app).get(`/api/public/clubs/${next}`)).status).toBe(200);
});

describe('pictures', () => {
  const url = () => `/api/clubs/${sample.club.slug}/manage/images`;
  const upload = (agent: Agent, query: string, bytes: Buffer, type = 'image/png') => agent.post(`${url()}?${query}`).set('Content-Type', type).send(bytes);

  it('are checked by their bytes, stored once, and cached only as long as a removal may take', async () => {
    const owner = await signIn(sample.owner);
    const first = await upload(owner, 'kind=LOGO', png);
    expect(first.status).toBe(201);
    const second = await upload(owner, 'kind=LOGO&alt=Our%20logo', webp, 'image/png');
    expect(second.body).toMatchObject({ kind: 'LOGO', alt: 'Our logo' });
    expect((await request(app).get(first.body.url)).status).toBe(404);
    const served = await request(app).get(second.body.url);
    expect(served.headers).toMatchObject({ 'content-type': 'image/webp', 'cache-control': 'public, max-age=86400, s-maxage=3600, stale-while-revalidate=86400', 'x-content-type-options': 'nosniff' });
    // A removed picture is gone at its address, and that answer is not kept.
    const removed = await request(app).get(first.body.url);
    expect([removed.status, removed.headers['cache-control'] ?? '']).not.toContainEqual(expect.stringContaining('max-age'));
    expect(served.body.equals(webp)).toBe(true);
    // Another address for the same bytes would get past that cache every time.
    expect((await request(app).get(`${second.body.url}?again=1`)).status).toBe(400);
    expect((await request(app).get(`/api/public/clubs/${sample.club.slug}`)).body.logoUrl).toBe(second.body.url);

    expect((await upload(owner, 'kind=GALLERY', Buffer.from('<svg onload="alert(1)"></svg>'), 'image/png')).status).toBe(415);
    expect((await upload(owner, 'kind=GALLERY', Buffer.from('<svg/>'), 'image/svg+xml')).status).toBe(415);
    const large = await upload(owner, 'kind=GALLERY', Buffer.concat([png, Buffer.alloc(600_001)]));
    expect([large.status, large.body.error]).toEqual([413, 'That picture is too large. Please choose one under 600 KB.']);
    // Only this route takes raw bytes.
    expect((await owner.post(`/api/clubs/${sample.club.slug}/manage/submit`).set('Content-Type', 'image/png').send(png)).status).toBe(415);
  });

  it('belong to one club', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const owner = await signIn(sample.owner); const stranger = await signIn(other.owner);
    const photo = (await upload(owner, `kind=COACH&memberId=${sample.coachMember.id}`, png)).body;
    expect((await request(app).get(`/api/public/clubs/${sample.club.slug}`)).body.coaches).toEqual([expect.objectContaining({ photoUrl: photo.url, title: 'Head coach' })]);
    expect((await upload(owner, `kind=COACH&memberId=${other.coachMember.id}`, png)).status).toBe(404);
    expect((await upload(owner, 'kind=COACH', png)).status).toBe(400);
    expect((await stranger.delete(`${url()}/${photo.id}`).send({})).status).toBe(404);
    expect((await stranger.delete(`/api/clubs/${other.club.slug}/manage/images/${photo.id}`).send({})).status).toBe(404);
    const coach = await signIn(sample.coach); const page = `/api/clubs/${sample.club.slug}/manage/my-coach-page`;
    expect((await upload(coach, 'kind=LOGO', png)).status).toBe(403);
    // Coaches look after their own card, and nobody else's.
    expect((await upload(coach, `kind=COACH&memberId=${sample.ownerMember.id}`, png)).status).toBe(403);
    const own = (await upload(coach, `kind=COACH&memberId=${sample.coachMember.id}`, png)).body;
    expect((await coach.patch(page).send({ coachTitle: 'Senior coach' })).body).toMatchObject({ coachTitle: 'Senior coach', photoId: own.id });
    expect((await coach.patch(page).send({ permissions: ['MONEY'] })).status).toBe(400);
    expect((await owner.get(page)).status).toBe(404);
    expect((await coach.delete(`${url()}/${own.id}`).send({})).status).toBe(200);
  });
});

describe('what a club sells', () => {
  it('is edited and archived inside its own club only', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const owner = await signIn(sample.owner); const base = `/api/clubs/${sample.club.slug}/manage`;
    for (const [path, id] of [['tiers', other.tiers.normal.id], ['classes', other.classType.id], ['coaching', other.coachingType.id], ['packages', other.package.id], ['pass-plans', other.passPlan.id]]) {
      expect((await owner.patch(`${base}/${path}/${id}`).send({ name: 'Taken over' })).status).toBe(404);
      expect((await owner.delete(`${base}/${path}/${id}`).send({})).status).toBe(404);
    }
    expect((await owner.patch(`${base}/pass-plans/${sample.passPlan.id}`).send({ tierIds: [other.tiers.normal.id] })).status).toBe(404);
    expect((await owner.patch(`${base}/coaching/${sample.coachingType.id}`).send({ tierId: other.tiers.normal.id })).status).toBe(404);
    expect((await owner.delete(`${base}/closures/nothing`).send({})).status).toBe(404);
  });

  it('keeps a price while tables use it, and brings archived things back', async () => {
    const owner = await signIn(sample.owner); const base = `/api/clubs/${sample.club.slug}/manage`;
    const refused = await owner.delete(`${base}/tiers/${sample.tiers.normal.id}`).send({});
    expect([refused.status, refused.body.error]).toEqual([409, '4 tables use Normal. Give them another price on the map first.']);
    const peak = { weekdays: [5, 1, 1], startMinute: 1080, endMinute: 1320, hourlyPrice: 1800 };
    const tier = (await owner.post(`${base}/tiers`).send({ name: 'Gold', description: '', color: '#aa7700', hourlyPrice: 2000, peakPrices: [peak] })).body;
    expect(tier).toMatchObject({ active: true, tableCount: 0, peakPrices: [{ weekdays: [1, 5] }] });
    expect((await owner.delete(`${base}/tiers/${tier.id}`).send({})).body.active).toBe(false);
    // The same name again is the same price, not a clash with the archived one.
    expect((await owner.post(`${base}/tiers`).send({ name: 'Gold', description: '', color: '#aa7700', hourlyPrice: 2200, peakPrices: [] })).body).toMatchObject({ id: tier.id, active: true, hourlyPrice: 2200, peakPrices: [] });
    expect((await owner.post(`${base}/tiers`).send({ name: 'Bad', description: '', color: '#aa7700', hourlyPrice: 2200, peakPrices: [{ ...peak, endMinute: 600 }] })).status).toBe(400);

    const pack = (await owner.delete(`${base}/packages/${sample.package.id}`).send({})).body;
    expect(pack.active).toBe(false);
    expect((await request(app).get(`/api/public/clubs/${sample.club.slug}`)).body.packages).toEqual([]);
    expect((await owner.patch(`${base}/packages/${sample.package.id}`).send({ active: true, price: 13000 })).body).toMatchObject({ active: true, price: 13000 });

    const session = await prisma.booking.create({ data: {
      businessId: sample.club.id, outletId: sample.outlet.id, kind: 'CLASS', classTypeId: sample.classType.id, capacity: 4, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 93_600_000),
    } });
    const busy = await owner.delete(`${base}/classes/${sample.classType.id}`).send({});
    expect([busy.status, busy.body.error]).toEqual([409, 'Beginner class still has 1 date in the calendar. Cancel it first, or wait until it is over.']);
    const closing = await owner.delete(`${base}/outlets/${sample.outlet.id}`).send({});
    expect([closing.status, closing.body.error]).toEqual([409, 'Bukit Merah still has 1 booking to come. Move or cancel it in the calendar first.']);
    await prisma.booking.delete({ where: { id: session.id } });
  });

  it('limits what a package pays for without touching credits already bought', async () => {
    const owner = await signIn(sample.owner); const base = `/api/clubs/${sample.club.slug}/manage/packages`;
    const input = { name: 'Tables only', description: '', category: 'Table rental', price: 12000, credits: 14400, validityDays: 180 };
    expect((await owner.post(base).send({ ...input, usableFor: ['TABLE', 'TABLE'] })).status).toBe(400);
    expect((await owner.post(base).send({ ...input, usableFor: ['BLOCK'] })).status).toBe(400);
    const pack = (await owner.post(base).send({ ...input, usableFor: ['CLASS', 'TABLE'] })).body;
    expect(pack.usableFor).toEqual(['TABLE', 'CLASS']);
    const onSite = async () => (await request(app).get(`/api/public/clubs/${sample.club.slug}`)).body.packages.find((item: { id: string }) => item.id === pack.id);
    expect((await onSite()).usableFor).toEqual(['TABLE', 'CLASS']);
    const lot = await prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId: sample.player.id }, { amount: 100, source: 'PACKAGE', label: 'Tables only', usableFor: ['TABLE', 'CLASS'], expiresAt: null }));
    expect((await owner.patch(`${base}/${pack.id}`).send({ usableFor: ['COACHING', 'CLASS', 'TABLE'] })).body.usableFor).toEqual([]);
    expect((await onSite()).usableFor).toEqual([]);
    expect((await prisma.creditLot.findUniqueOrThrow({ where: { id: lot.id } })).usableFor).toEqual(['TABLE', 'CLASS']);
  });

  it('shows closures until they are over', async () => {
    const owner = await signIn(sample.owner); const base = `/api/clubs/${sample.club.slug}/manage`;
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    const add = (startAt: string, endAt: string) => owner.post(`${base}/outlets/${sample.outlet.id}/closures`).send({ startAt, endAt, reason: 'New Year' });
    expect((await add(at(2), at(1))).status).toBe(400);
    expect((await add(at(-3), at(-2))).status).toBe(400);
    const { closures } = (await add(at(1), at(5))).body;
    expect(closures).toEqual([expect.objectContaining({ reason: 'New Year' })]);
    expect((await owner.delete(`${base}/closures/${closures[0].id}`).send({})).body.closures).toEqual([]);
  });
});

describe('a page that starts after a row from another list', () => {
  it('of the public club list is empty, so a hidden club shows nothing of where it sorts', async () => {
    const stamp = randomBytes(3).toString('hex');
    const club = (letter: string, status: 'LIVE' | 'DRAFT') => prisma.business.create({ data: { slug: `cursor-${stamp}-${letter}`, name: `Cursor ${stamp} ${letter}`, status } });
    const [first, hidden, last] = [await club('a', 'LIVE'), await club('m', 'DRAFT'), await club('z', 'LIVE')];
    try {
      const list = (cursor: string) => request(app).get(`/api/public/clubs?search=${stamp}&take=1&cursor=${cursor}`).expect(200);
      expect((await list(hidden.id)).body).toEqual({ items: [], nextCursor: null });
      expect((await list(sample.club.id)).body).toEqual({ items: [], nextCursor: null });
      expect((await list(first.id)).body.items.map((item: { slug: string }) => item.slug)).toEqual([last.slug]);
    } finally { await prisma.business.deleteMany({ where: { slug: { startsWith: `cursor-${stamp}-` } } }); }
  });

  it('of a club’s history is empty for another club’s row, or one this person may not read', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const at = `/api/clubs/${sample.club.slug}/manage/audit`;
    const row = (businessId: string, resourceType: string, summary: string) => prisma.businessAuditEvent.create({ data: { businessId, actorName: 'Courtly', action: 'test.cursor', resourceType, summary } });
    const older = await row(sample.club.id, 'club', 'Older page change');
    const newer = await row(sample.club.id, 'club', 'Newer page change');
    const team = await row(sample.club.id, 'member', 'A team change');
    const foreign = await row(other.club.id, 'club', 'Another club’s change');
    const pageStaff = await newPerson('Page Only');
    await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: pageStaff.id, permissions: ['SETTINGS'] } });
    const staff = await signIn(pageStaff);
    expect((await staff.get(`${at}?take=1&cursor=${foreign.id}`).expect(200)).body).toEqual({ items: [], nextCursor: null });
    expect((await staff.get(`${at}?take=1&cursor=${team.id}`).expect(200)).body).toEqual({ items: [], nextCursor: null });
    expect((await staff.get(`${at}?take=1&cursor=${newer.id}`).expect(200)).body.items.map((item: { id: string }) => item.id)).toEqual([older.id]);
  });
});

describe('a live club that someone has a booking or money with', () => {
  const HOUR = 3_600_000;
  const fresh = async () => { const club = await prisma.$transaction(tx => createSampleClub(tx)); return { club, boss: await signIn(club.owner), manage: `/api/clubs/${club.club.slug}/manage` }; };
  const ahead = (club: SampleClub, place: object | null, kind: 'TABLE' | 'BLOCK' = 'TABLE') => {
    const startAt = new Date(Date.now() + 48 * HOUR);
    return prisma.booking.create({ data: {
      businessId: club.club.id, outletId: club.outlet.id, kind, startAt, endAt: new Date(startAt.getTime() + HOUR), tables: { create: [{ tableId: club.tables[0]!.id, startAt, endAt: startAt }] },
      ...(place ? { places: { create: { userId: club.player.id, method: 'FREE', price: 0, ...place } } } : {}),
    } });
  };
  /** Each takes away something approval asked for. */
  const undoings = (club: SampleClub, manage: string, boss: Agent) => ({
    'clearing the hours': () => boss.patch(`${manage}/outlets/${club.outlet.id}`).send({ openingHours: [] }),
    'clearing the address': () => boss.patch(`${manage}/outlets/${club.outlet.id}`).send({ address: '' }),
    'clearing the description': () => boss.patch(`${manage}/settings`).send({ description: '' }),
    'clearing every contact': () => boss.patch(`${manage}/settings`).send({ publicEmail: '', publicPhone: '', whatsapp: '' }),
    'clearing the legal name': () => boss.patch(`${manage}/settings`).send({ business: { legalName: '' } }),
    'taking every table off the map': async () => { const [outlet] = (await boss.get(`${manage}/outlets`)).body; return boss.put(`${manage}/outlets/${club.outlet.id}/map`).send({ version: outlet.mapVersion, floors: outlet.floors.map((room: { tables: unknown[] }) => ({ ...room, tables: [] })) }); },
  });

  it('keeps what approval required while a booking is still to come', async () => {
    const { club, boss, manage } = await fresh();
    // Only the booking is at stake here: the credits the sample player starts with have run out.
    await prisma.creditLot.updateMany({ where: { businessId: club.club.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const booking = await ahead(club, { status: 'CONFIRMED' });
    for (const [what, undo] of Object.entries(undoings(club, manage, boss))) {
      if (what === 'taking every table off the map') continue; // Its own rule about that table's booking answers first.
      const answer = await undo();
      expect([what, answer.status]).toEqual([what, 409]);
      expect(answer.body.error).toContain('Bukit Merah Table Tennis is live and still has 1 booking to come');
    }
    const hours = await boss.patch(`${manage}/outlets/${club.outlet.id}`).send({ openingHours: [] });
    expect(hours.body.error).toBe('Bukit Merah Table Tennis is live and still has 1 booking to come. This change would leave it with no opening hours, so nobody could book. Move or cancel what is booked in the calendar first, then try again.');
    // What does not take anything away is saved as always.
    expect((await boss.patch(`${manage}/settings`).send({ description: 'New words.', publicPhone: '' })).status).toBe(200);
    expect((await boss.patch(`${manage}/outlets/${club.outlet.id}`).send({ openingHours: [{ weekday: 1, startMinute: 600, endMinute: 660 }] })).status).toBe(200);
    // A request waiting for its answer and a table someone is paying for are bookings too; one whose hold ran out is not, nor a block.
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    const clear = () => boss.patch(`${manage}/settings`).send({ description: '' });
    const restore = () => boss.patch(`${manage}/settings`).send({ description: 'Back.' }).expect(200);
    for (const place of [{ status: 'REQUESTED', holdExpiresAt: new Date(Date.now() + HOUR) }, { status: 'AWAITING_PAYMENT', method: 'CARD', holdExpiresAt: new Date(Date.now() + 60_000) }]) {
      const held = await ahead(club, place);
      expect((await clear()).status).toBe(409);
      await prisma.place.updateMany({ where: { bookingId: held.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
      expect((await clear()).status).toBe(200);
      await restore();
      await prisma.booking.update({ where: { id: held.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    }
    await ahead(club, null, 'BLOCK');
    expect((await clear()).status).toBe(200);
  });

  it('keeps it while players hold credits, a membership, or money on its way', async () => {
    const { club, boss, manage } = await fresh();
    const holder = { businessId: club.club.id, userId: club.player.id };
    const clear = () => boss.patch(`${manage}/settings`).send({ description: '' });
    const refusedFor = async (what: string) => { const answer = await clear(); expect([answer.status, answer.body.error]).toEqual([409, `Bukit Merah Table Tennis is live and ${what}. This change would leave it with no description, so nobody could book. Wait until that is used up, ended or refunded, then try again.`]); };
    // The sample player starts with credits.
    await refusedFor('players still hold credits');
    for (const [what, undo] of Object.entries(undoings(club, manage, boss))) expect([what, (await undo()).status]).toEqual([what, 409]);
    const closing = await boss.delete(`${manage}/outlets/${club.outlet.id}`).send({});
    expect([closing.status, closing.body.error]).toEqual([409, 'Bukit Merah Table Tennis is live and players still hold credits. This change would leave it with no open outlet, so nobody could book. Wait until that is used up, ended or refunded, then try again.']);
    expect((await boss.patch(`${manage}/outlets/${club.outlet.id}`).send({ active: false })).status).toBe(409);
    // Spent or run out, they are nobody's money any more.
    await prisma.creditLot.updateMany({ where: holder, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await clear()).status).toBe(200);
    await boss.patch(`${manage}/settings`).send({ description: 'Back.' }).expect(200);
    const pass = await prisma.pass.create({ data: { ...holder, planId: club.passPlan.id, name: 'Monthly', tierIds: [], windows: [], startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 30 * 86_400_000) } });
    await refusedFor('a membership is still running or about to start');
    await prisma.pass.update({ where: { id: pass.id }, data: { cancelledAt: new Date() } });
    const order = await prisma.order.create({ data: { ...holder, kind: 'PACKAGE', method: 'CARD', packageId: club.package.id, description: 'Ten hours', snapshot: {}, amount: 12_000, currency: 'SGD', status: 'PENDING' } });
    await refusedFor('a purchase or refund is still on its way');
    await prisma.order.update({ where: { id: order.id }, data: { status: 'CANCELLED' } });
    expect((await clear()).status).toBe(200);
  });

  it('lets a club nobody has anything with undo it all, and any club close an outlet that is not its last', async () => {
    const { club, boss, manage } = await fresh();
    await prisma.creditLot.updateMany({ where: { businessId: club.club.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    for (const [what, undo] of Object.entries(undoings(club, manage, boss))) expect([what, (await undo()).status]).toEqual([what, 200]);
    expect((await boss.delete(`${manage}/outlets/${club.outlet.id}`).send({})).body.active).toBe(false);
    expect((await boss.get(`${manage}/settings`)).body.status).toBe('LIVE');

    // Two outlets, credits held: the second closes as before, the last one does not.
    const two = await fresh();
    const second = (await two.boss.post(`${two.manage}/outlets`).send({ ...outletInput, name: 'Second hall', openingHours: everyDay })).body;
    // Adding one that is not ready yet is not taking anything away, nor is renaming it.
    expect(second.floors[0].tables).toEqual([]);
    expect((await two.boss.patch(`${two.manage}/outlets/${second.id}`).send({ name: 'Annexe' })).status).toBe(200);
    expect((await two.boss.delete(`${two.manage}/outlets/${second.id}`).send({})).body.active).toBe(false);
    expect((await two.boss.delete(`${two.manage}/outlets/${two.club.outlet.id}`).send({})).status).toBe(409);
    // A club that is not live is still being set up: nothing is refused.
    await prisma.business.update({ where: { id: two.club.club.id }, data: { status: 'SUSPENDED' } });
    expect((await two.boss.patch(`${two.manage}/settings`).send({ description: '' })).status).toBe(200);
  });
});
