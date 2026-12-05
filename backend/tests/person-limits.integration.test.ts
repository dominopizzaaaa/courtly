import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config, type AdminOperatorCredential } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createPerson, createSampleClub, type SampleClub } from '../src/sample-club.js';
import { signIn } from './helpers/session.js';

/** Limits that belong to a person, whichever address or club they act from.
 * The session helper switches limits off; these tests switch them back on. */
const NAMESPACES = ['club-invitation-create', 'club-invitation-person', 'club-invitation-recipient', 'privacy-request', 'calendar-sync', 'calendar-settings', 'club-member-change'];
const original = { email: { ...config.email }, operators: config.adminOperators };
let first: SampleClub; let second: SampleClub;
beforeAll(async () => {
  [first, second] = [await prisma.$transaction(tx => createSampleClub(tx)), await prisma.$transaction(tx => createSampleClub(tx))];
  // The first club's owner also runs the second club's team.
  await prisma.clubMember.create({ data: { businessId: second.club.id, userId: first.owner.id, permissions: ['TEAM', 'BOOKINGS'] } });
});
beforeEach(async () => {
  config.e2eRateLimitBypass = false;
  await prisma.rateLimitCounter.deleteMany({ where: { namespace: { in: NAMESPACES } } });
});
afterEach(() => { config.e2eRateLimitBypass = true; Object.assign(config.email, original.email); config.adminOperators = original.operators; });
afterAll(() => prisma.$disconnect());

const manage = (club: SampleClub) => `/api/clubs/${club.club.slug}/manage`;

describe('club invitations', () => {
  it('are counted per person over all their clubs', async () => {
    const owner = await signIn(first.owner);
    const send = (club: SampleClub, n: number) => owner.post(`${manage(club)}/invites`).send({ email: `many.${n}.${Date.now()}@example.test`, isCoach: true, permissions: [] });
    for (let n = 0; n < 40; n += 1) expect((await send(n % 2 ? second : first, n)).status).toBe(201);
    const refused = await send(second, 40);
    expect(refused.status).toBe(429);
    expect(refused.body.error).toContain('You have created many invitations');
  }, 60_000);

  it('email one address at most three times a day from one person, whichever club sends it', async () => {
    config.email.enabled = true; config.email.mode = 'capture';
    const owner = await signIn(first.owner);
    const email = `same.${Date.now()}@example.test`;
    const send = (club: SampleClub) => owner.post(`${manage(club)}/invites`).send({ email, isCoach: true, permissions: [] });
    for (const club of [first, first, second]) expect((await send(club)).body.emailed).toBe(true);
    const fourth = await send(second);
    expect(fourth.status).toBe(201);
    expect(fourth.body.emailed).toBe(false);
    expect(await prisma.outboundDelivery.count({ where: { eventType: 'CLUB_INVITATION', recipientKey: email } })).toBe(3);
  });
});

describe('privacy requests', () => {
  it('stop after ten a day, and send operators nothing more', async () => {
    config.email.enabled = true; config.email.mode = 'capture';
    config.adminOperators = [{ id: 'operator-test', name: 'Test Operator', email: `operator.${Date.now()}@example.test` } as AdminOperatorCredential];
    const person = await prisma.$transaction(tx => createPerson(tx, 'Privacy Looper'));
    const agent = await signIn(person);
    let refused;
    try {
      for (let n = 0; n < 10; n += 1) {
        const made = await agent.post('/api/privacy/requests').send({ type: 'ACCESS' }).expect(201);
        await agent.post(`/api/privacy/requests/${made.body.request.id}/cancel`).send({}).expect(200);
      }
      refused = await agent.post('/api/privacy/requests').send({ type: 'ACCESS' });
    } finally {
      // Other files list every open request, so none is left behind.
      for (const open of await prisma.privacyRequest.findMany({ where: { subjectUserId: person.id, status: { notIn: ['CANCELLED'] } } })) {
        await agent.post(`/api/privacy/requests/${open.id}/cancel`).send({});
      }
    }
    expect(refused.status).toBe(429);
    expect(await prisma.outboundDelivery.count({ where: { eventType: 'PRIVACY_REQUEST', recipientEmail: config.adminOperators[0]!.email } })).toBe(10);
  }, 60_000);
});

describe('calendar and team changes', () => {
  it('limit how often one person syncs a calendar', async () => {
    const agent = await signIn(await prisma.$transaction(tx => createPerson(tx, 'Calendar Clicker')));
    for (let n = 0; n < 12; n += 1) expect((await agent.post('/api/calendar/sync').send({})).status).not.toBe(429);
    expect((await agent.post('/api/calendar/sync').send({})).status).toBe(429);
  });

  it('limit how often one person changes the team, which emails the people changed', async () => {
    const owner = await signIn(first.owner);
    for (let n = 0; n < 60; n += 1) expect((await owner.patch(`${manage(first)}/members/${first.coachMember.id}`).send({ coachTitle: `Coach ${n}` })).status).toBe(200);
    expect((await owner.patch(`${manage(first)}/members/${first.coachMember.id}`).send({ coachTitle: 'One more' })).status).toBe(429);
  }, 60_000);
});
