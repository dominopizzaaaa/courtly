import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { newPerson, noticesTo } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let other: SampleClub; let owner: Agent;
let ask: string; let manage: string;

beforeAll(async () => {
  [sample, other] = [await prisma.$transaction(tx => createSampleClub(tx)), await prisma.$transaction(tx => createSampleClub(tx))];
  owner = await signIn(sample.owner);
  ask = `/api/clubs/${sample.club.slug}/coach-request`;
  manage = `/api/clubs/${sample.club.slug}/manage`;
});
afterAll(() => prisma.$disconnect());

describe('asking to coach at a club', () => {
  it('needs a confirmed email, and is refused to someone who already coaches there', async () => {
    const unconfirmed = await newPerson('Unconfirmed Coach');
    await prisma.user.update({ where: { id: unconfirmed.id }, data: { emailVerifiedAt: null } });
    expect((await (await signIn(unconfirmed)).post(ask).send({ message: '' }).expect(403)).body.code).toBe('EMAIL_VERIFICATION_REQUIRED');
    expect((await (await signIn(sample.coach)).post(ask).send({ message: '' }).expect(409)).body.error).toContain('already coach');
    expect(await prisma.coachRequest.count({ where: { businessId: sample.club.id } })).toBe(0);
  });

  it('tells the team, waits for an answer, and a decline holds for 30 days', async () => {
    const person = await newPerson('Hopeful Coach'); const agent = await signIn(person);
    expect((await agent.get(ask).expect(200)).body).toBeNull();
    const { body: asked } = await agent.post(ask).send({ message: 'Former state player, Mandarin and English' }).expect(201);
    expect(asked).toMatchObject({ status: 'PENDING', askAgainFrom: null });
    await agent.post(ask).send({ message: '' }).expect(409);
    expect((await noticesTo(sample.owner.id)).at(-1)).toMatchObject({ title: `Hopeful Coach asked to coach at ${sample.club.name}`, href: `/manage/${sample.club.slug}/team` });

    const { body: waiting } = await owner.get(`${manage}/coach-requests`).expect(200);
    expect(waiting).toEqual([expect.objectContaining({ id: asked.id, name: 'Hopeful Coach', email: person.email, emailVerified: true, message: 'Former state player, Mandarin and English' })]);
    // Another club cannot see or answer it.
    await (await signIn(other.owner)).post(`/api/clubs/${other.club.slug}/manage/coach-requests/${asked.id}/accept`).send({}).expect(404);

    await owner.post(`${manage}/coach-requests/${asked.id}/decline`).send({}).expect(200);
    await owner.post(`${manage}/coach-requests/${asked.id}/accept`).send({}).expect(409);
    expect((await noticesTo(person.id)).at(-1)?.title).toContain('isn’t taking you on');
    const { body: declined } = await agent.get(ask).expect(200);
    expect(declined.status).toBe('DECLINED');
    expect(Date.parse(declined.askAgainFrom) - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect((await agent.post(ask).send({ message: '' }).expect(409)).body.error).toContain('You can ask again from');
    expect(await prisma.clubMember.count({ where: { businessId: sample.club.id, userId: person.id } })).toBe(0);

    await prisma.coachRequest.update({ where: { id: asked.id }, data: { answeredAt: new Date(Date.now() - 31 * 86_400_000) } });
    expect((await agent.get(ask).expect(200)).body.askAgainFrom).toBeNull();
    const { body: again } = await agent.post(ask).send({ message: '' }).expect(201);
    await agent.delete(ask).expect(200);
    expect((await owner.post(`${manage}/coach-requests/${again.id}/accept`).send({}).expect(409)).body.error).toContain('took this request back');
  });

  it('makes them a coach once accepted, and nothing more', async () => {
    const person = await newPerson('New Coach'); const agent = await signIn(person);
    const { body: asked } = await agent.post(ask).send({ message: '' }).expect(201);
    // Someone who manages the team, but is not the owner, may accept.
    const manager = await newPerson('Team Manager');
    await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: manager.id, permissions: ['TEAM'] } });
    await (await signIn(manager)).post(`${manage}/coach-requests/${asked.id}/accept`).send({}).expect(200);

    const member = await prisma.clubMember.findUniqueOrThrow({ where: { businessId_userId: { businessId: sample.club.id, userId: person.id } } });
    expect(member).toMatchObject({ active: true, isCoach: true, isOwner: false, permissions: [] });
    expect((await agent.get(ask).expect(200)).body.status).toBe('ACCEPTED');
    expect((await noticesTo(person.id)).at(-1)).toMatchObject({ title: `You’re now a coach at ${sample.club.name}`, href: `/manage/${sample.club.slug}/my-coach-page` });
    const { body: me } = await agent.get('/api/auth/me').expect(200);
    expect(me.clubs).toContainEqual(expect.objectContaining({ slug: sample.club.slug, isCoach: true, permissions: [] }));
    expect((await owner.get(`${manage}/coach-requests`).expect(200)).body).toEqual([]);
    expect((await agent.post(ask).send({ message: '' }).expect(409)).body.error).toContain('already coach');
  });
});
