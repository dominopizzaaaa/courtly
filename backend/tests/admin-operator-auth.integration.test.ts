import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { forgetEndedOperatorSessions } from '../src/admin-session.js';
import { app } from '../src/app.js';
import { config, type AdminOperatorCredential } from '../src/config.js';
import { generateTotpCode } from '../src/account-security-crypto.js';
import { prisma } from '../src/db.js';
import { allJobs } from '../src/background-jobs.js';

const password = 'Courtly-named-admin-test-123';
const totpSecret = 'JBSWY3DPEHPK3PXP';
const original = {
  adminOperators: config.adminOperators, adminPassword: config.adminPassword,
  adminSessionSecret: config.adminSessionSecret, adminSessionSecretConfigured: config.adminSessionSecretConfigured,
};

async function namedOperator(): Promise<AdminOperatorCredential> {
  return {
    id: 'ops_named_test', name: 'Named Test Operator', email: 'named.operator@example.test',
    passwordHash: await bcrypt.hash(password, 12), totpSecret,
  };
}

afterEach(async () => {
  config.adminOperators = original.adminOperators;
  config.adminPassword = original.adminPassword;
  config.adminSessionSecret = original.adminSessionSecret;
  config.adminSessionSecretConfigured = original.adminSessionSecretConfigured;
  await prisma.rateLimitCounter.deleteMany({ where: { namespace: { startsWith: 'admin-' } } });
});
beforeEach(async () => {
  await prisma.rateLimitCounter.deleteMany({ where: { namespace: { startsWith: 'admin-' } } });
});

describe.sequential('named admin operator authentication', () => {
  it('binds the named operator and expiry to a signed, credential-versioned cookie', async () => {
    const operator = await namedOperator();
    config.adminOperators = [operator];
    config.adminPassword = 'legacy-must-not-win';
    config.adminSessionSecret = Buffer.alloc(32, 21);
    config.adminSessionSecretConfigured = true;
    const agent = request.agent(app);

    await agent.post('/api/admin/login').send({ password: 'legacy-must-not-win' }).expect(400);
    await agent.post('/api/admin/login').send({ email: operator.email, password: 'wrong-password' }).expect(401);
    await agent.post('/api/admin/login').send({ email: operator.email, password }).expect(401);
    const code = generateTotpCode(totpSecret);
    const login = await agent.post('/api/admin/login').send({
      email: operator.email.toUpperCase(), password, totpCode: code,
    }).expect(200);
    expect(login.body).toEqual({
      ok: true, authMode: 'named', operator: { id: operator.id, name: operator.name, email: operator.email },
    });
    expect((await agent.get('/api/admin/session').expect(200)).body).toMatchObject({
      configured: true, authenticated: true, authMode: 'named', sensitiveAccess: true,
      operator: { id: operator.id, name: operator.name, email: operator.email },
    });

    config.adminOperators = [{ ...operator, name: 'Renamed Operator' }];
    expect((await agent.get('/api/admin/session').expect(200)).body.authenticated).toBe(false);

    config.adminOperators = [operator];
    // A code seen over someone's shoulder is worth nothing once it was used.
    const reused = await request(app).post('/api/admin/login').send({ email: operator.email, password, totpCode: code }).expect(401);
    expect(reused.body.error).toBe('That code was already used. Wait for the next one.');
    await agent.post('/api/admin/login').send({
      email: operator.email, password, totpCode: generateTotpCode(totpSecret, Date.now() + 30_000),
    }).expect(200);
    config.adminOperators = [{ ...operator, passwordHash: await bcrypt.hash('rotated-password', 12) }];
    expect((await agent.get('/api/admin/session').expect(200)).body).toMatchObject({
      authenticated: false, operator: null, sensitiveAccess: false,
    });
  });

  it('ends the session on the server, so a kept copy of the cookie is worth nothing', async () => {
    const operator = await namedOperator();
    config.adminOperators = [operator];
    config.adminSessionSecret = Buffer.alloc(32, 22);
    config.adminSessionSecretConfigured = true;
    const signIn = async (step: number, cookie?: string) => {
      const pending = request(app).post('/api/admin/login');
      if (cookie) pending.set('Cookie', cookie);
      const response = await pending.send({ email: operator.email, password, totpCode: generateTotpCode(totpSecret, Date.now() + step * 30_000) }).expect(200);
      return response.headers['set-cookie']![0]!.split(';')[0]!;
    };
    const opens = (cookie: string, path = '/api/admin/overview') => request(app).get(path).set('Cookie', cookie);

    const [laptop, phone] = [await signIn(-1), await signIn(0)];
    await opens(laptop).expect(200);
    const signedOut = await request(app).post('/api/admin/logout').set('Cookie', laptop).expect(200);
    expect(signedOut.headers['set-cookie']![0]).toMatch(/^courtly_admin=;/u);

    for (const path of ['/api/admin/overview', '/api/admin/clubs', '/api/admin/privacy-requests']) await opens(laptop, path).set('X-Courtly-Privacy-Operator', '1').expect(401);
    await request(app).post('/api/admin/clubs/any-club/approve').set('Cookie', laptop).send({ note: '' }).expect(401);
    expect((await opens(laptop, '/api/admin/session').expect(200)).body).toMatchObject({ authenticated: false, operator: null, sensitiveAccess: false });
    // Signing out twice, or with nothing or nonsense to sign out, is not an error.
    for (const cookie of [laptop, 'courtly_admin=nonsense', 'other=1']) await request(app).post('/api/admin/logout').set('Cookie', cookie).expect(200);

    // Only that one ended, and signing in again over the other replaces it.
    await opens(phone).expect(200);
    const again = await signIn(1, phone);
    await opens(phone).expect(401);
    await opens(again).expect(200);

    // Nobody who reads the table can sign in with what it holds.
    const value = decodeURIComponent(again.split('=')[1]!);
    const { sessionId } = JSON.parse(Buffer.from(value.split('.')[0]!, 'base64url').toString('utf8'));
    expect(await prisma.operatorSession.findUnique({ where: { idHash: sessionId } })).toBeNull();
    await prisma.operatorSession.deleteMany();
    await opens(again).expect(401);
  });

  it('forgets sessions whose time is up, and no others', async () => {
    const now = new Date();
    const [ended, live] = ['a'.repeat(64), 'b'.repeat(64)];
    await prisma.operatorSession.createMany({ data: [{ idHash: ended, expiresAt: now }, { idHash: live, expiresAt: new Date(now.getTime() + 1) }] });
    await forgetEndedOperatorSessions(now);
    expect((await prisma.operatorSession.findMany({ where: { idHash: { in: [ended, live] } } })).map(row => row.idHash)).toEqual([live]);
    await prisma.operatorSession.deleteMany({ where: { idHash: live } });
    expect(allJobs.map(job => job.name)).toContain('operator-sessions');
  });

  it('keeps legacy local sessions away from sensitive reads and mutations', async () => {
    config.adminOperators = [];
    config.adminPassword = 'legacy-local-admin-test';
    const agent = request.agent(app);
    const login = await agent.post('/api/admin/login').send({ password: config.adminPassword }).expect(200);
    expect(login.body).toEqual({ ok: true, authMode: 'legacy', operator: null });
    await agent.get('/api/admin/overview').expect(200);
    const privacy = await agent.get('/api/admin/privacy-requests').set('X-Courtly-Privacy-Operator', '1').expect(403);
    expect(privacy.body).toMatchObject({ code: 'NAMED_ADMIN_REQUIRED' });
    for (const decision of ['approve', 'send-back', 'suspend']) {
      const response = await agent.post(`/api/admin/clubs/any-club/${decision}`).send({ note: 'No name, no decision' }).expect(403);
      expect(response.body).toMatchObject({ code: 'NAMED_ADMIN_REQUIRED' });
    }
  });
});
