import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { ClubPermission } from '@prisma/client';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { lockTeam } from '../src/clubs/team-rules.js';
import { createPerson, createSampleClub, type SampleClub } from '../src/sample-club.js';
import { signIn } from './helpers/session.js';

type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let base: string;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  owner = await signIn(sample.owner); base = `/api/clubs/${sample.club.slug}/manage`;
});
beforeEach(async () => { await prisma.rateLimitCounter.deleteMany({ where: { namespace: 'club-invitation-create' } }); });
afterAll(() => prisma.$disconnect());

const person = (name: string) => prisma.$transaction(tx => createPerson(tx, name));
async function staff(name: string, permissions: ClubPermission[]) {
  const user = await person(name);
  return { user, member: await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: user.id, permissions } }), agent: await signIn(user) };
}
const invite = (agent: Agent, email: string, role: { isCoach?: boolean; permissions?: ClubPermission[] }) => agent.post(`${base}/invites`).send({ email, isCoach: false, permissions: [], ...role });
const tokenOf = (link: string) => link.split('/invite/')[1]!;

describe('access', () => {
  it('follows each permission', async () => {
    const bookings = await staff('Booking Staff', ['BOOKINGS']);
    expect((await bookings.agent.get(`${base}/settings`)).status).toBe(403);
    expect((await bookings.agent.post(`${base}/tiers`).send({})).status).toBe(403);
    expect((await bookings.agent.patch(`${base}/members/${sample.coachMember.id}`).send({ coachTitle: 'Me' })).status).toBe(403);
    expect((await bookings.agent.post(`${base}/invites`).send({})).status).toBe(403);
    // They need to know who coaches, not their email or pay.
    const members = (await bookings.agent.get(`${base}/members`)).body;
    expect(members).toEqual([expect.objectContaining({ id: sample.coachMember.id, email: '', rates: [] })]);
    expect((await bookings.agent.get(`${base}/classes`)).body[0].coachPay).toBe(0);
    const coach = await signIn(sample.coach);
    expect((await coach.get(`${base}/members`)).status).toBe(403);
    expect((await (await signIn(sample.player)).get(`${base}/members`)).status).toBe(404);
  });

  it('cannot be raised by someone who does not hold it', async () => {
    const manager = await staff('Team Manager', ['TEAM', 'BOOKINGS']);
    const peer = await staff('Peer Manager', ['TEAM']);
    const helper = await staff('Helper', ['BOOKINGS']);
    const patch = (agent: Agent, id: string, body: object) => agent.patch(`${base}/members/${id}`).send(body);
    expect((await patch(manager.agent, helper.member.id, { permissions: ['BOOKINGS', 'MONEY'] })).status).toBe(403);
    expect((await patch(manager.agent, helper.member.id, { permissions: ['TEAM'] })).status).toBe(403);
    expect((await patch(manager.agent, manager.member.id, { permissions: ['TEAM', 'BOOKINGS', 'MONEY'] })).status).toBe(403);
    expect((await patch(manager.agent, peer.member.id, { permissions: ['BOOKINGS'] })).status).toBe(403);
    expect((await patch(manager.agent, peer.member.id, { coachBio: 'Rewritten' })).status).toBe(403);
    expect((await manager.agent.delete(`${base}/members/${peer.member.id}`).send({})).status).toBe(403);
    for (const body of [{ permissions: [] }, { active: false }, { coachBio: 'Rewritten' }]) expect((await patch(manager.agent, sample.ownerMember.id, body)).status).toBe(403);
    expect((await manager.agent.delete(`${base}/members/${sample.ownerMember.id}`).send({})).status).toBe(403);
    expect((await invite(manager.agent, 'a@sample.test', { permissions: ['MONEY'] })).status).toBe(403);
    expect((await invite(manager.agent, 'a@sample.test', { permissions: ['TEAM'] })).status).toBe(403);
    expect((await invite(manager.agent, 'a@sample.test', {})).status).toBe(400);
    // What they hold, they may hand out.
    expect((await patch(manager.agent, helper.member.id, { permissions: ['BOOKINGS'], isCoach: true })).body).toMatchObject({ isCoach: true });
    expect((await patch(owner, helper.member.id, { permissions: ['BOOKINGS', 'TEAM'] })).body.permissions).toEqual(['BOOKINGS', 'TEAM']);
    const alerts = (await helper.agent.get('/api/me/notifications')).body;
    expect(JSON.stringify(alerts)).toContain('You are now a coach, with access to bookings and the team.');
  });

  it('leaves someone who left the team as they were, until they are brought back', async () => {
    const manager = await staff('Tess TeamOnly', ['TEAM']);
    const former = await staff('Fay Former', ['BOOKINGS']);
    const patch = (agent: Agent, body: object) => agent.patch(`${base}/members/${former.member.id}`).send(body);
    expect((await owner.delete(`${base}/members/${former.member.id}`).send({})).body.active).toBe(false);
    const told = () => prisma.notification.count({ where: { userId: former.user.id } });
    const history = () => prisma.businessAuditEvent.count({ where: { businessId: sample.club.id, resourceId: former.member.id } });
    const [alerts, rows] = [await told(), await history()];
    // Nobody is being removed, so "may remove" is not the rule: nothing may be written onto them.
    for (const body of [{ permissions: ['BOOKINGS', 'PLAYERS', 'CATALOGUE', 'MONEY', 'TEAM', 'SETTINGS'], isCoach: true }, { permissions: ['MONEY'] }, { permissions: [] }, { isCoach: true }]) {
      const refused = await patch(manager.agent, body);
      expect([refused.status, refused.body.error]).toEqual([409, 'Fay Former is no longer on the team. Bring them back first, then change what they do.']);
    }
    expect((await patch(owner, { permissions: ['MONEY'] })).status).toBe(409);
    expect(await prisma.clubMember.findUniqueOrThrow({ where: { id: former.member.id } })).toMatchObject({ active: false, isCoach: false, permissions: ['BOOKINGS'] });
    expect([await told(), await history()]).toEqual([alerts, rows]);
    // Removing them again is nothing new either.
    expect((await manager.agent.delete(`${base}/members/${former.member.id}`).send({})).status).toBe(200);
    expect([await told(), await history()]).toEqual([alerts, rows]);
    // Coming back is giving access, so it follows the same rule as giving it.
    expect((await patch(manager.agent, { active: true })).status).toBe(403);
    expect((await patch(owner, { active: true })).body).toMatchObject({ active: true, isCoach: false, permissions: ['BOOKINGS'] });
  });

  it('needs the password again, except for a coach’s page', async () => {
    const helper = await staff('Quiet Helper', ['BOOKINGS']);
    const stale = await signIn(sample.owner);
    await prisma.authSession.updateMany({ where: { userId: sample.owner.id }, data: { recentAuthAt: new Date(0) } });
    expect((await stale.patch(`${base}/members/${helper.member.id}`).send({ permissions: [] })).body.code).toBe('RECENT_AUTH_REQUIRED');
    expect((await stale.delete(`${base}/members/${helper.member.id}`).send({})).status).toBe(428);
    expect((await invite(stale, 'b@sample.test', { isCoach: true })).status).toBe(428);
    expect((await stale.patch(`${base}/members/${sample.coachMember.id}`).send({ coachBio: 'Coaches juniors.' })).body.coachBio).toBe('Coaches juniors.');
    owner = await signIn(sample.owner);
  });

  it('lets the owner coach, and nothing else about them changes', async () => {
    const mine = `${base}/members/${sample.ownerMember.id}`;
    expect((await owner.patch(mine).send({ isCoach: true, coachTitle: 'Founder' })).body).toMatchObject({ isCoach: true, coachTitle: 'Founder', isOwner: true });
    expect((await owner.delete(mine).send({})).status).toBe(409);
    expect((await owner.patch(mine).send({ permissions: ['BOOKINGS'] })).status).toBe(409);
  });
});

it('keeps a coach who still has sessions to come', async () => {
  const start = Date.now() + 86_400_000;
  const booking = await prisma.booking.create({ data: {
    businessId: sample.club.id, outletId: sample.outlet.id, kind: 'COACHING', coachingTypeId: sample.coachingType.id, coachMemberId: sample.coachMember.id, coachUserId: sample.coach.id,
    startAt: new Date(start), endAt: new Date(start + 3_600_000),
  } });
  const member = `${base}/members/${sample.coachMember.id}`;
  const message = 'Chen Coach still has 1 session to come. Open the calendar and give it to another coach or cancel it, then try again.';
  const removed = await owner.delete(member).send({});
  expect([removed.status, removed.body.error]).toEqual([409, message]);
  expect((await owner.patch(member).send({ isCoach: false, permissions: ['BOOKINGS'] })).status).toBe(409);
  await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
  expect((await owner.delete(member).send({})).body.active).toBe(false);
  expect((await (await signIn(sample.coach)).get('/api/auth/me')).body.clubs).toEqual([]);
  expect((await request(app).get(`/api/public/clubs/${sample.club.slug}`)).body.coaches.map((coach: { name: string }) => coach.name)).not.toContain('Chen Coach');
  expect((await owner.patch(member).send({ active: true })).body.active).toBe(true);
});

it('lets a coach go whose only session to come is a request nobody answered in time', async () => {
  const club = await prisma.$transaction(tx => createSampleClub(tx));
  const boss = await signIn(club.owner);
  const startAt = new Date(Date.now() + 2 * 86_400_000);
  const asked = (holdExpiresAt: Date, at = startAt) => prisma.booking.create({ data: {
    businessId: club.club.id, outletId: club.outlet.id, kind: 'COACHING', coachingTypeId: club.coachingType.id, coachMemberId: club.coachMember.id, coachUserId: club.coach.id,
    startAt: at, endAt: new Date(at.getTime() + 3_600_000), tables: { create: [{ tableId: club.tables[0]!.id, startAt: at, endAt: new Date(at.getTime() + 3_600_000) }] },
    places: { create: { userId: club.player.id, status: 'REQUESTED', method: 'FREE', price: 0, holdExpiresAt } },
  }, include: { places: true } });
  const waiting = await asked(new Date(Date.now() + 3_600_000));
  const member = `/api/clubs/${club.club.slug}/manage/members/${club.coachMember.id}`;
  // A request still waiting for its answer is a session to come.
  expect((await boss.delete(member).send({})).status).toBe(409);
  await prisma.place.update({ where: { id: waiting.places[0]!.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
  // Nothing has swept it. It no longer counts anywhere else, so not here either.
  expect((await boss.patch(member).send({ isCoach: false, permissions: ['BOOKINGS'] })).body).toMatchObject({ isCoach: false });
  expect(await prisma.booking.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ status: 'CANCELLED' });
  expect((await boss.patch(member).send({ isCoach: true })).body).toMatchObject({ isCoach: true });
  await asked(new Date(Date.now() - 1000), new Date(startAt.getTime() + 86_400_000));
  expect((await boss.delete(member).send({})).body.active).toBe(false);
});

it('gives one coach their own price and pay', async () => {
  const url = `${base}/members/${sample.coachMember.id}/rates`;
  const rate = { classTypeId: null, coachingTypeId: sample.coachingType.id, coachPay: 6000, price: 9500 };
  expect((await owner.put(url).send({ rates: [rate, { classTypeId: sample.classType.id, coachingTypeId: null, coachPay: null, price: null }] })).body.rates).toEqual([rate]);
  expect((await request(app).get(`/api/public/clubs/${sample.club.slug}`)).body.coachingTypes[0].coachPrices).toEqual([{ memberId: sample.coachMember.id, price: 9500 }]);
  expect((await owner.put(url).send({ rates: [{ ...rate, classTypeId: sample.classType.id }] })).status).toBe(400);
  expect((await owner.put(url).send({ rates: [{ ...rate, coachingTypeId: null, classTypeId: sample.classType.id }] })).status).toBe(400);
  const other = await prisma.$transaction(tx => createSampleClub(tx));
  expect((await owner.put(url).send({ rates: [{ ...rate, coachingTypeId: other.coachingType.id }] })).status).toBe(404);
  expect((await owner.put(`${base}/members/${other.coachMember.id}/rates`).send({ rates: [] })).status).toBe(404);
});

describe('invitations', () => {
  it('work once, for the invited address, from the link', async () => {
    const invited = await person('Ivy Invited');
    // The link is proof enough when the address was never verified.
    await prisma.user.update({ where: { id: invited.id }, data: { emailVerifiedAt: null } });
    const created = (await invite(owner, invited.email.toUpperCase(), { isCoach: true, permissions: ['BOOKINGS'] })).body;
    expect(created).toMatchObject({ email: invited.email, emailed: false });
    const token = tokenOf(created.link);
    expect((await request(app).get(`/api/public/invites/${token}`)).body).toMatchObject({ clubName: sample.club.name, email: invited.email, isCoach: true, permissions: ['BOOKINGS'] });
    expect((await owner.get(`${base}/invites`)).body).toEqual([expect.not.objectContaining({ link: expect.anything() })]);

    const wrong = await (await signIn(sample.player)).post(`/api/invites/${token}/accept`).send({});
    expect(wrong.status).toBe(403);
    expect(wrong.body.error).toContain(`This invitation is for ${invited.email}.`);
    const agent = await signIn(invited);
    expect((await agent.post(`/api/invites/${created.id}/accept`).send({})).body.code).toBe('EMAIL_VERIFICATION_REQUIRED');
    const joined = await agent.post(`/api/invites/${token}/accept`).send({});
    expect(joined.body.clubs).toEqual([expect.objectContaining({ slug: sample.club.slug, isCoach: true, permissions: ['BOOKINGS'] })]);
    const again = await agent.post(`/api/invites/${token}/accept`).send({});
    expect([again.status, again.body.error]).toEqual([410, 'This invitation was already used.']);
    expect((await request(app).get(`/api/public/invites/${token}`)).status).toBe(410);
    expect((await invite(owner, invited.email, { isCoach: true })).status).toBe(409);
    expect(JSON.stringify((await owner.get('/api/me/notifications')).body)).toContain('Ivy Invited joined your team');
  });

  it('reach a verified account inside Courtly, without the link', async () => {
    const invited = await person('Vera Verified');
    const agent = await signIn(invited);
    const { id } = (await invite(owner, invited.email, { permissions: ['PLAYERS'] })).body;
    expect(JSON.stringify((await agent.get('/api/me/notifications')).body)).toContain(`/invite/${id}`);
    expect((await request(app).get(`/api/public/invites/${id}`)).status).toBe(404);
    expect((await (await signIn(sample.player)).get(`/api/public/invites/${id}`)).status).toBe(404);
    expect((await agent.get(`/api/public/invites/${id}`)).body.clubName).toBe(sample.club.name);
    expect((await agent.post(`/api/invites/${id}/accept`).send({})).status).toBe(200);
  });

  it('stop working when they expire, are replaced or are cancelled', async () => {
    const invited = await person('Late Larry'); const agent = await signIn(invited);
    const first = (await invite(owner, invited.email, { isCoach: true })).body;
    const second = (await invite(owner, invited.email, { isCoach: true })).body;
    const accept = (link: string) => agent.post(`/api/invites/${tokenOf(link)}/accept`).send({});
    expect((await accept(first.link)).body.error).toMatch(/cancelled or replaced/);
    await prisma.clubInvite.update({ where: { id: second.id }, data: { createdAt: new Date(0), expiresAt: new Date(Date.now() - 1000) } });
    expect((await accept(second.link)).body.error).toMatch(/has expired/);
    expect((await owner.get(`${base}/invites`)).body).toEqual([]);
    const third = (await invite(owner, invited.email, { isCoach: true })).body;
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    expect((await (await signIn(other.owner)).delete(`/api/clubs/${other.club.slug}/manage/invites/${third.id}`).send({})).status).toBe(404);
    expect((await owner.delete(`${base}/invites/${third.id}`).send({})).status).toBe(200);
    expect((await accept(third.link)).status).toBe(410);
    expect((await agent.get('/api/auth/me')).body.clubs).toEqual([]);
    expect((await agent.post('/api/invites/not-a-real-token-at-all-0000000000/accept').send({})).status).toBe(404);
  });

  it('are not sent or cancelled by someone who lost the team at that moment', async () => {
    const manager = await staff('Racing Rae', ['TEAM', 'BOOKINGS']);
    const invited = await person('Never Asked');
    const standing = (await invite(manager.agent, (await person('Standing Stan')).email, { permissions: ['BOOKINGS'] })).body;
    const emails = () => prisma.outboundDelivery.count({ where: { recipientEmail: invited.email } });
    // The owner's change holds the team; both requests have passed the door and wait for it.
    let sending!: Promise<{ status: number; body: { error?: string } }>; let cancelling!: Promise<{ status: number }>;
    await prisma.$transaction(async tx => {
      await lockTeam(tx, sample.club.id);
      sending = invite(manager.agent, invited.email, { permissions: ['BOOKINGS'] }).then(answer => answer);
      cancelling = manager.agent.delete(`${base}/invites/${standing.id}`).send({}).then(answer => answer);
      await new Promise(resolve => setTimeout(resolve, 300));
      await tx.clubMember.update({ where: { id: manager.member.id }, data: { permissions: ['BOOKINGS'] } });
    });
    const [sent, cancelled] = [await sending, await cancelling];
    expect([sent.status, sent.body.error]).toEqual([403, 'Your access at this club just changed. Reload the page.']);
    expect(cancelled.status).toBe(403);
    expect(await prisma.clubInvite.count({ where: { businessId: sample.club.id, email: invited.email } })).toBe(0);
    expect(await emails()).toBe(0);
    expect(await prisma.clubInvite.findUniqueOrThrow({ where: { id: standing.id } })).toMatchObject({ revokedAt: null });
  });

  it('stop working when whoever sent them can no longer give that access', async () => {
    // Only the owner gives TEAM, so this manager was made so directly.
    const manager = await staff('Mona Manager', ['TEAM', 'MONEY', 'BOOKINGS']);
    const [cashier, booker, later] = [await person('Cash Ier'), await person('Book Er'), await person('Late Ron')];
    const forMoney = (await invite(manager.agent, cashier.email, { permissions: ['MONEY'] })).body;
    const forBookings = (await invite(manager.agent, booker.email, { permissions: ['BOOKINGS'] })).body;
    const forLater = (await invite(manager.agent, later.email, { permissions: ['BOOKINGS'] })).body;
    // Taking MONEY away cancels what they invited people to with it, and nothing else.
    expect((await owner.patch(`${base}/members/${manager.member.id}`).send({ permissions: ['TEAM', 'BOOKINGS'] })).status).toBe(200);
    expect((await owner.get(`${base}/invites`)).body.map((open: { id: string }) => open.id)).toEqual(expect.not.arrayContaining([forMoney.id]));
    expect((await (await signIn(cashier)).post(`/api/invites/${tokenOf(forMoney.link)}/accept`).send({})).status).toBe(410);
    expect((await (await signIn(booker)).post(`/api/invites/${tokenOf(forBookings.link)}/accept`).send({})).status).toBe(200);
    // However their access shrank, accepting checks it again.
    await prisma.clubMember.update({ where: { id: manager.member.id }, data: { permissions: ['TEAM'] } });
    const refused = await (await signIn(later)).post(`/api/invites/${tokenOf(forLater.link)}/accept`).send({});
    expect(refused.status).toBe(410);
    expect(refused.body.error).toContain('can no longer give this access');
    // Removed from the team, they can give nothing.
    await prisma.clubMember.update({ where: { id: manager.member.id }, data: { permissions: ['TEAM', 'BOOKINGS'] } });
    const again = (await invite(manager.agent, later.email, { permissions: ['BOOKINGS'] })).body;
    expect((await owner.delete(`${base}/members/${manager.member.id}`).send({})).status).toBe(200);
    expect(await prisma.clubInvite.findUniqueOrThrow({ where: { id: again.id } })).toMatchObject({ revokedAt: expect.any(Date) });
    expect((await (await signIn(later)).post(`/api/invites/${tokenOf(again.link)}/accept`).send({})).status).toBe(410);
  });
});
