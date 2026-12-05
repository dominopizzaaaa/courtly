import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { deriveSecurityClaimToken, generateTotpCode } from '../src/account-security-crypto.js';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createSampleClub, SAMPLE_PASSWORD, type SampleClub } from '../src/sample-club.js';
import { newPerson } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

/** Limits belong to the account being attacked or the person pressing, so more
 * addresses to call from do not buy more tries. */
let sample: SampleClub;
beforeAll(async () => { config.e2eRateLimitBypass = false; sample = await prisma.$transaction(tx => createSampleClub(tx)); });
beforeEach(() => prisma.rateLimitCounter.deleteMany());
afterAll(async () => { await prisma.rateLimitCounter.deleteMany(); app.set('trust proxy', false); await prisma.$disconnect(); });

const address = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
const tryLogin = (email: string, password: string) => request(app).post('/api/auth/login').set('X-Forwarded-For', address()).send({ email, password });

it('one account takes only so many wrong passwords, from however many addresses', async () => {
  app.set('trust proxy', 1);
  const person = await newPerson('Guessed At'); const neighbour = await newPerson('Left Alone');
  const answers: number[] = [];
  for (let turn = 0; turn < 52; turn += 1) answers.push((await tryLogin(person.email, `wrong-${turn}-password`)).status);
  expect([answers[0], answers.at(-1)]).toEqual([401, 429]);
  expect((await tryLogin(neighbour.email, SAMPLE_PASSWORD)).status).toBe(200);
}, 60_000);

it('a stranger at one address cannot lock someone else out, and a reset opens the account again', async () => {
  app.set('trust proxy', 1);
  const person = await newPerson('Kept Out');
  const from = (ip: string, password: string) => request(app).post('/api/auth/login').set('X-Forwarded-For', ip).send({ email: person.email, password });
  // One stranger: ten wrong passwords from their address, then only they are stopped.
  const stranger = address();
  const answers: number[] = [];
  for (let turn = 0; turn < 12; turn += 1) answers.push((await from(stranger, `wrong-${turn}-password`)).status);
  expect([answers[9], answers[10], answers[11]]).toEqual([401, 429, 429]);
  expect((await from(address(), SAMPLE_PASSWORD)).status).toBe(200);
  // Many addresses at once stop the account for everyone, closed rather than open…
  for (let turn = 0; turn < 50; turn += 1) await from(address(), `wrong-${turn}-again`);
  const locked = await from(address(), SAMPLE_PASSWORD);
  expect(locked.status).toBe(429);
  expect(locked.body.error).toContain('reset your password');
  // …until its owner resets the password from the mailbox.
  const emailWas = config.email.enabled;
  config.email.enabled = true;
  try {
    const owner = address();
    await request(app).post('/api/auth/password-reset/request').set('X-Forwarded-For', owner).send({ email: person.email }).expect(202);
    const claim = await prisma.passwordResetClaim.findFirstOrThrow({ where: { userId: person.id } });
    await request(app).post('/api/auth/password-reset/confirm').set('X-Forwarded-For', owner)
      .send({ token: deriveSecurityClaimToken('password-reset', claim.id, claim.tokenKeyId), password: 'A-fresh-password-123' }).expect(200);
    expect((await from(owner, 'A-fresh-password-123')).status).toBe(200);
  } finally { config.email.enabled = emailWas; }
}, 60_000);

it('one mailbox gets only so many reset emails, whether or not it has an account', async () => {
  app.set('trust proxy', 1);
  for (const email of [sample.player.email, 'nobody@sample.test']) {
    const answers: number[] = [];
    for (let turn = 0; turn < 6; turn += 1) answers.push((await request(app).post('/api/auth/password-reset/request').set('X-Forwarded-For', address()).send({ email })).status);
    expect(answers).toEqual([202, 202, 202, 202, 202, 429]);
  }
});

it('one operator takes only so many wrong passwords, from however many addresses', async () => {
  app.set('trust proxy', 1);
  const before = config.adminOperators;
  config.adminOperators = [{ id: 'ops_tries', name: 'Tries', email: 'tries@example.test', passwordHash: '$2b$04$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu', totpSecret: 'JBSWY3DPEHPK3PXP' }];
  try {
    const answers: number[] = [];
    for (let turn = 0; turn < 21; turn += 1) answers.push((await request(app).post('/api/admin/login').set('X-Forwarded-For', address()).send({ email: 'tries@example.test', password: `wrong-${turn}` })).status);
    expect([answers[0], answers[19], answers[20]]).toEqual([401, 401, 429]);
    // From one address, a stranger stops at ten and the operator is not locked out by them.
    await prisma.rateLimitCounter.deleteMany();
    const stranger = address();
    const fromOne: number[] = [];
    for (let turn = 0; turn < 11; turn += 1) fromOne.push((await request(app).post('/api/admin/login').set('X-Forwarded-For', stranger).send({ email: 'tries@example.test', password: `wrong-${turn}` })).status);
    expect([fromOne[9], fromOne[10]]).toEqual([401, 429]);
    expect((await request(app).post('/api/admin/login').set('X-Forwarded-For', address()).send({ email: 'tries@example.test', password: 'wrong-elsewhere' })).status).toBe(401);
  } finally { config.adminOperators = before; }
}, 60_000);

it('people behind one network address do not use up each other’s reset emails', async () => {
  for (let turn = 0; turn < 12; turn += 1) await request(app).post('/api/auth/password-reset/request').send({ email: `shared-${turn}@example.test` }).expect(202);
});

it('one account takes only so many wrong codes after the right password', async () => {
  const person = await newPerson('Two Step'); const agent = await signIn(person);
  const { enrollmentId, secret } = (await agent.post('/api/account/security/mfa/enrollment').send({}).expect(201)).body;
  await agent.post('/api/account/security/mfa/enable').send({ enrollmentId, code: generateTotpCode(secret) }).expect(200);
  const answers: number[] = [];
  for (let round = 0; round < 5; round += 1) {
    await prisma.rateLimitCounter.deleteMany();
    const login = await request(app).post('/api/auth/login').send({ email: person.email, password: SAMPLE_PASSWORD });
    answers.push(login.status);
    if (login.status !== 202) break;
    for (let turn = 0; turn < 5; turn += 1) await request(app).post('/api/auth/mfa/challenge').send({ challengeId: login.body.challengeId, method: 'RECOVERY_CODE', code: 'AAAA-BBBB-CCCC' }).expect(401);
  }
  expect(answers).toEqual([202, 202, 202, 202, 429]);
}, 60_000);

it('one person can only start so many bookings, payments, pictures and Stripe links', async () => {
  const player = await signIn(sample.player); const owner = await signIn(sample.owner);
  const manage = `/api/clubs/${sample.club.slug}/manage`;
  const routes: Array<[typeof player, string]> = [
    [player, `/api/clubs/${sample.club.slug}/bookings`], [player, `/api/me/bookings/${randomUUID()}/move`], [player, `/api/clubs/${sample.club.slug}/orders`],
    [player, `/api/me/orders/${randomUUID()}/checkout`], [owner, `${manage}/images`], [owner, `${manage}/stripe/connect`],
  ];
  const open: string[] = [];
  for (const [agent, path] of routes) {
    await prisma.rateLimitCounter.deleteMany();
    let status = 0;
    for (let turn = 0; turn < 130 && status !== 429; turn += 1) ({ status } = await agent.post(path).send({}));
    if (status !== 429) open.push(path);
  }
  expect(open).toEqual([]);
}, 60_000);
