import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { same } from '../src/clubs/changes.js';
import type { ClubMember, ClubSettings, ManageOutlet, ManagePackage, ManagePassPlan, ManageTier } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { createPerson, createSampleClub, type SampleClub } from '../src/sample-club.js';
import { signIn } from './helpers/session.js';

/** Two people of one club with the same form open. `was` is what their form held. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let staff: Agent; let base: string;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  base = `/api/clubs/${sample.club.slug}/manage`;
  const person = await createPerson(prisma, 'Sam Staff');
  await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: person.id, permissions: ['CATALOGUE', 'MONEY'] } });
  [owner, staff] = [await signIn(sample.owner), await signIn(person)];
});
afterAll(() => prisma.$disconnect());

const history = async (resourceId: string) => (await prisma.businessAuditEvent.findMany({ where: { businessId: sample.club.id, resourceId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(row => row.summary);
const listed = async <T extends { id: string }>(path: string, id: string) => ((await owner.get(`${base}/${path}`)).body as T[]).find(item => item.id === id)!;
const refused = (answer: { status: number; body: { code?: string; error: string } }, what: string) => {
  expect([answer.status, answer.body.code]).toEqual([409, 'CHANGED_SINCE']);
  expect(answer.body.error).toBe(`${what} changed while you had this open, so your change was not saved. What you typed is still here. Save again to use it, or cancel to keep what is saved now.`);
};

it('compares lists by what is in them', () => {
  expect(same([{ a: 1, b: [2, 1] }, 'x'], ['x', { b: [1, 2], a: 1 }])).toBe(true);
  expect(same([1, 1, 2], [1, 2, 2])).toBe(false);
  expect(same(null, 0)).toBe(false);
  expect(same(['a', 'b'], ['a,b'])).toBe(false);
});

describe('two people with the same thing open', () => {
  // Each: what one person saves first, what the other may still save, and what is refused.
  const kinds = [
    { path: 'tiers', what: 'This table price', id: () => sample.tiers.normal.id, first: { hourlyPrice: 1300 }, apart: { description: 'New nets' }, clash: { peakPrices: [{ weekdays: [1], startMinute: 1080, endMinute: 1320, hourlyPrice: 1250 }] } },
    { path: 'classes', what: 'This class', id: () => sample.classType.id, first: { price: 7500 }, apart: { level: 'All levels' }, clash: { coachPay: 9000 } },
    { path: 'coaching', what: 'This 1-1 session', id: () => sample.coachingType.id, first: { minutes: 90 }, apart: { name: 'Private lesson' }, clash: { price: 8500 } },
    { path: 'packages', what: 'This credit top-up', id: () => sample.package.id, first: { price: 13000 }, apart: { category: 'Tables' }, clash: { credits: 20000 } },
    { path: 'pass-plans', what: 'This membership', id: () => sample.passPlan.id, first: { windows: [{ weekdays: [6], startMinute: 540, endMinute: 720 }] }, apart: { description: 'Quiet hours' }, clash: { tierIds: () => [sample.tiers.premium.id] } },
  ];
  it.each(kinds)('keeps both changes to $path, and refuses one that replaces the other', async ({ path, what, id, first, apart, clash: given }) => {
    const url = `${base}/${path}/${id()}`; const opened = await listed(path, id());
    const clash = Object.fromEntries(Object.entries(given).map(([key, value]) => [key, typeof value === 'function' ? value() : value]));
    await owner.patch(url).send({ ...first, was: opened }).expect(200);
    expect((await staff.patch(url).send({ ...apart, was: opened }).expect(200)).body).toMatchObject({ ...first, ...apart });

    const lines = await history(id());
    const answer = await staff.patch(url).send({ ...clash, was: opened });
    refused(answer, what);
    expect(answer.body.latest).toMatchObject({ ...first, ...apart });
    expect(await listed(path, id())).toMatchObject({ ...first, ...apart });
    expect(await history(id())).toEqual(lines);
    // Having seen it, the same person may go on.
    expect((await staff.patch(url).send({ ...clash, was: answer.body.latest }).expect(200)).body).toMatchObject({ ...first, ...clash });
  });

  it('settles the same price saved at the same moment for one of them', async () => {
    const url = `${base}/packages/${sample.package.id}`;
    for (let round = 0; round < 5; round += 1) {
      const was = await listed<ManagePackage>('packages', sample.package.id);
      const prices = [was.price + 100, was.price + 200];
      const answers = await Promise.all([owner, staff].map((agent, index) => agent.patch(url).send({ price: prices[index], was })));
      expect(answers.map(answer => answer.status).sort()).toEqual([200, 409]);
      expect((await listed<ManagePackage>('packages', sample.package.id)).price).toBe(prices[answers.findIndex(answer => answer.status === 200)]);
    }
  });

  it('works for an outlet and for its opening hours', async () => {
    const url = `${base}/outlets/${sample.outlet.id}`; const was = await listed<ManageOutlet>('outlets', sample.outlet.id);
    const hours = (endMinute: number) => was.openingHours.map(hour => (hour.weekday === 1 ? { ...hour, endMinute } : hour));
    await owner.patch(url).send({ openingHours: hours(1380), was: { openingHours: was.openingHours } }).expect(200);
    // The name has nothing to do with the hours.
    await staff.patch(url).send({ name: 'Redhill', was }).expect(200);
    const answer = await staff.patch(url).send({ openingHours: hours(1200), was: { openingHours: was.openingHours } });
    refused(answer, 'These opening hours');
    expect(answer.body.latest.openingHours).toEqual(hours(1380));
    await owner.patch(url).send({ address: '2 New Road', was }).expect(200);
    refused(await staff.patch(url).send({ directions: 'Opposite 1 Sample Road', was }), 'This outlet');
    expect(await listed('outlets', sample.outlet.id)).toMatchObject({ name: 'Redhill', address: '2 New Road', directions: was.directions, openingHours: hours(1380) });
    expect(await history(sample.outlet.id)).toEqual(['Changed the opening hours of Bukit Merah', 'Changed the details of Redhill', 'Changed the details of Redhill']);
  });

  it('works for a coach’s own prices and pay', async () => {
    const url = `${base}/members/${sample.coachMember.id}/rates`;
    const rate = (coachPay: number, price: number | null) => ({ classTypeId: null, coachingTypeId: sample.coachingType.id, coachPay, price });
    const was = { rates: [] };
    await owner.put(url).send({ rates: [rate(6000, 9500)], was }).expect(200);
    const answer = await staff.put(url).send({ rates: [rate(5500, null)], was });
    refused(answer, 'These prices and pay');
    expect(answer.body.latest).toEqual({ rates: [rate(6000, 9500)] });
    expect((await staff.put(url).send({ rates: [rate(5500, null)], was: answer.body.latest }).expect(200)).body.rates).toEqual([rate(5500, null)]);
  });

  it('works for someone’s access, and for a coach card the coach writes too', async () => {
    const url = `${base}/members/${sample.coachMember.id}`; const coach = await signIn(sample.coach); const mine = `${base}/my-coach-page`;
    const manager = await createPerson(prisma, 'Mia Manager');
    await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: manager.id, permissions: ['TEAM', 'BOOKINGS', 'PLAYERS'] } });
    const second = await signIn(manager);
    const was = await listed<ClubMember>('members', sample.coachMember.id); const who = `What is saved for ${sample.coach.name}`;
    await owner.patch(url).send({ permissions: ['BOOKINGS'], was }).expect(200);
    // The card has nothing to do with their access, which stays as it was just set.
    expect((await second.patch(url).send({ coachTitle: 'Senior coach', was }).expect(200)).body).toMatchObject({ permissions: ['BOOKINGS'], coachTitle: 'Senior coach' });
    const answer = await second.patch(url).send({ permissions: ['PLAYERS'], was });
    refused(answer, who);
    expect(Object.keys(answer.body.latest).sort()).toEqual(['active', 'coachBio', 'coachTitle', 'isCoach', 'permissions']);
    refused(await coach.patch(mine).send({ coachTitle: 'Coach', was: { coachTitle: was.coachTitle, coachBio: was.coachBio } }), 'Your coach page');
    await coach.patch(mine).send({ coachBio: 'Twenty years.', was: { coachTitle: was.coachTitle, coachBio: was.coachBio } }).expect(200);
    refused(await owner.patch(url).send({ coachBio: 'Ten years.', was }), who);
    const lines = await history(sample.coachMember.id);
    await owner.patch(url).send({ isCoach: true, permissions: ['BOOKINGS'] }).expect(200);
    await coach.patch(mine).send({ coachTitle: 'Senior coach', coachBio: 'Twenty years.' }).expect(200);
    expect(await history(sample.coachMember.id)).toEqual(lines);
    expect(await listed('members', sample.coachMember.id)).toMatchObject({ permissions: ['BOOKINGS'], coachTitle: 'Senior coach', coachBio: 'Twenty years.' });
  });

  it('never takes back what was saved by archiving or bringing back', async () => {
    const url = `${base}/packages/${sample.package.id}`; const was = await listed<ManagePackage>('packages', sample.package.id);
    await owner.patch(url).send({ price: 15500, was }).expect(200);
    expect((await staff.delete(url).send({}).expect(200)).body).toMatchObject({ active: false, price: 15500 });
    // Someone who still has it open changes it, which does not put it back on sale.
    expect((await owner.patch(url).send({ category: 'Old', was }).expect(200)).body).toMatchObject({ active: false, category: 'Old' });
    for (const agent of [owner, staff]) expect((await agent.patch(url).send({ active: true }).expect(200)).body).toMatchObject({ active: true, price: 15500, category: 'Old' });
    expect((await history(sample.package.id)).filter(line => line.startsWith('Brought back'))).toHaveLength(1);
  });

  it('lets one of two people add an archived table price again', async () => {
    const input = { name: 'Gold', description: '', color: '#8a6d1d', hourlyPrice: 2000, peakPrices: [] };
    const tier = (await owner.post(`${base}/tiers`).send(input).expect(201)).body as ManageTier;
    await owner.delete(`${base}/tiers/${tier.id}`).send({}).expect(200);
    const answers = await Promise.all([owner, staff].map((agent, index) => agent.post(`${base}/tiers`).send({ ...input, hourlyPrice: 2100 + index })));
    expect(answers.map(answer => answer.status).sort()).toEqual([201, 409]);
    expect((await listed<ManageTier>('tiers', tier.id)).hourlyPrice).toBe(answers.find(answer => answer.status === 201)!.body.hourlyPrice);
  });
});

it('answers a save with the words as stored, which is what the next save has to carry as `was`', async () => {
  const coach = await signIn(sample.coach); const page = `${base}/my-coach-page`;
  const typed = 'Twenty years of coaching.\n';
  const saved = (await coach.patch(page).send({ coachBio: typed, was: { coachBio: (await coach.get(page)).body.coachBio } })).body;
  expect(saved.coachBio).toBe('Twenty years of coaching.');
  // A form that kept what it sent would be told somebody else changed the page.
  refused(await coach.patch(page).send({ coachBio: 'More.', was: { coachBio: typed } }), 'Your coach page');
  expect((await coach.patch(page).send({ coachBio: 'More.', was: { coachBio: saved.coachBio } })).body.coachBio).toBe('More.');
});

it('writes nothing to the history when nothing changed', async () => {
  const club = await prisma.$transaction(tx => createSampleClub(tx)); const agent = await signIn(club.owner); const at = `/api/clubs/${club.club.slug}/manage`;
  const all = async <T>(path: string) => (await agent.get(`${at}/${path}`)).body as T[];
  // The whole form as it was, the way pages from before `was` send it, with the lists in another order.
  for (const path of ['tiers', 'classes', 'coaching', 'packages']) for (const item of await all<Record<string, unknown>>(path)) {
    const { id, active: _active, tableCount: _tables, soldCount: _sold, coachPrices: _prices, ...form } = item;
    await agent.patch(`${at}/${path}/${String(id)}`).send(form).expect(200);
  }
  const [plan] = await all<ManagePassPlan>('pass-plans');
  await agent.patch(`${at}/pass-plans/${plan!.id}`).send({ windows: plan!.windows.map(window => ({ ...window, weekdays: [...window.weekdays].reverse() })), tierIds: plan!.tierIds, was: plan }).expect(200);
  const [outlet] = await all<ManageOutlet>('outlets');
  const { name, address, directions, mapsUrl, openingHours } = outlet!;
  await agent.patch(`${at}/outlets/${outlet!.id}`).send({ name, address, directions, mapsUrl, active: true, openingHours: [...openingHours].reverse() }).expect(200);
  const coach = (await all<ClubMember>('members')).find(member => member.isCoach)!;
  await agent.put(`${at}/members/${coach.id}/rates`).send({ rates: coach.rates }).expect(200);
  expect(await prisma.businessAuditEvent.count({ where: { businessId: club.club.id } })).toBe(0);

  const closed = (await agent.post(`${at}/outlets/${outlet!.id}/closures`).send({ startAt: new Date(Date.now() + 3_600_000).toISOString(), endAt: new Date(Date.now() + 7_200_000).toISOString(), reason: '' }).expect(201)).body as ManageOutlet;
  await Promise.all([agent, await signIn(club.owner)].map(one => one.delete(`${at}/closures/${closed.closures[0]!.id}`).send({})));
  expect(await prisma.businessAuditEvent.count({ where: { businessId: club.club.id, action: 'closure.removed' } })).toBe(1);
});

it('still takes the whole form from a page that sends no `was`', async () => {
  const pack = await listed<ManagePackage>('packages', sample.package.id);
  const { id: _id, active: _active, soldCount: _sold, ...form } = pack;
  expect((await staff.patch(`${base}/packages/${pack.id}`).send({ ...form, price: 16000 }).expect(200)).body.price).toBe(16000);
  expect((await history(pack.id)).at(-1)).toBe(`Changed the price of ${pack.name} from S$155 to S$160`);
  await staff.patch(`${base}/packages/${pack.id}`).send({ price: 1, was: 'everything' }).expect(400);
});

it('works for the club’s settings, nested as the form holds them', async () => {
  const club = await prisma.$transaction(tx => createSampleClub(tx)); const at = `/api/clubs/${club.club.slug}/manage/settings`;
  const [one, other] = [await signIn(club.owner), await signIn(club.owner)];
  const opened = (await one.get(at)).body as ClubSettings;
  const was = { tagline: opened.tagline, description: opened.description, rules: opened.rules, business: opened.business };
  // Different parts: both are kept.
  await one.patch(at).send({ tagline: 'First tagline', was }).expect(200);
  await other.patch(at).send({ description: 'Their description', was }).expect(200);
  // The same part: the later one is refused and sees what is saved now.
  const clash = await other.patch(at).send({ tagline: 'Second tagline', was });
  refused(clash, 'These settings');
  expect(clash.body.latest).toMatchObject({ tagline: 'First tagline', description: 'Their description', rules: opened.rules });
  // A part that belongs with another: the shortest booking with the longest one.
  await one.patch(at).send({ rules: { maxBookingMinutes: opened.rules.maxBookingMinutes + 60 }, was }).expect(200);
  refused(await other.patch(at).send({ rules: { minBookingMinutes: opened.rules.minBookingMinutes + 30 }, was }), 'These settings');
  // Sending what is saved now goes through, and an old page without `was` still saves.
  await other.patch(at).send({ tagline: 'Second tagline', was: clash.body.latest }).expect(200);
  await other.patch(at).send({ tagline: 'Third tagline' }).expect(200);
  expect(((await one.get(at)).body as ClubSettings).tagline).toBe('Third tagline');
  await other.patch(at).send({ tagline: 'x', was: 'everything' }).expect(400);
});
