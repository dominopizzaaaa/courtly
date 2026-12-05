import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { currentSignupAcceptance } from './helpers/legal.js';

afterAll(() => prisma.$disconnect());
const input = () => ({ name: 'New Player', email: `New.${randomBytes(4).toString('hex')}@Sample.test`, phone: '+65 8123 4567', password: 'long-enough', ...currentSignupAcceptance });

it('signs someone up with one tick box and keeps the evidence', async () => {
  const agent = request.agent(app);
  const body = input();
  const response = await agent.post('/api/auth/register').send(body);
  expect(response.status).toBe(201);
  expect(response.body).toEqual({ user: expect.objectContaining({ name: 'New Player', email: body.email.toLowerCase(), emailVerified: false }), clubs: [], unreadNotifications: 0 });
  expect((await agent.get('/api/auth/me')).status).toBe(200);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: body.email.toLowerCase() }, include: { signupAcceptanceEvidence: true } });
  expect(user.ageConfirmedAt).toBeTruthy();
  expect(user.signupAcceptanceEvidence?.policySetHash).toBe(body.policySetHash);
  expect((await request(app).post('/api/auth/register').send(body)).status).toBe(409);
});

it('needs the box ticked, the current documents and nothing else', async () => {
  expect((await request(app).post('/api/auth/register').send({ ...input(), accepted: false })).status).toBe(400);
  expect((await request(app).post('/api/auth/register').send({ ...input(), policySetHash: '0'.repeat(64) })).body.code).toBe('LEGAL_DOCUMENTS_CHANGED');
  expect((await request(app).post('/api/auth/register').send({ ...input(), accountType: 'CLUB' })).status).toBe(400);
});


it('requires 6–15 phone digits at signup and on account edits, while keeping Chinese and emoji names', async () => {
  for (const phone of ['++++++', '() - ()', '12345', '1234567890123456']) {
    await request(app).post('/api/auth/register').send({ ...input(), phone }).expect(400);
  }
  const agent = request.agent(app);
  const body = { ...input(), name: '王小明 🏓', phone: '+65 (8123) 4567' };
  try {
    const registered = await agent.post('/api/auth/register').send(body).expect(201);
    expect(registered.body.user).toMatchObject({ name: body.name, phone: body.phone });
    await agent.patch('/api/auth/me').send({ phone: '++++++' }).expect(400);
    const saved = await agent.get('/api/auth/me').expect(200);
    expect(saved.body.user.phone).toBe(body.phone);
  } finally {
    await prisma.user.deleteMany({ where: { email: body.email.toLowerCase() } });
  }
});
