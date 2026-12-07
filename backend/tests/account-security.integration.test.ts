import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { issueSession } from '../src/auth.js';
import request from 'supertest';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { deriveSecurityClaimToken, generateTotpCode, generateTotpSecret, encryptMfaSecret } from '../src/account-security-crypto.js';
import { prisma } from '../src/db.js';
import { createPerson } from '../src/sample-club.js';
import { claimMfaChange, MFA_CHANGE_LIMIT, requireLiveSecuritySession } from '../src/account-security-policy.js';
import { PostgresRateLimitStore } from '../src/rate-limit.js';

const ownedUsers = new Set<string>();
const originalEmail = { ...config.email };
const originalBypass = config.e2eRateLimitBypass;

async function createUser(password = 'Courtly-security-test-123') {
  const user = await createPerson(prisma, 'Security Test');
  ownedUsers.add(user.id);
  return prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(password, 4) } });
}

async function sessionFor(userId: string, recent = true, lastSeenAt = new Date()) {
  const token = randomBytes(32).toString('base64url');
  const session = await prisma.authSession.create({ data: {
    id: createHash('sha256').update(token).digest('hex'), userId, lastSeenAt,
    recentAuthAt: recent ? new Date() : null, expiresAt: new Date(Date.now() + 3_600_000),
    userAgent: 'Courtly Test Browser',
  } });
  return { session, cookie: `${config.sessionCookie}=${token}` };
}

beforeEach(async () => {
  config.email.enabled = true; config.email.mode = 'capture'; config.e2eRateLimitBypass = false;
  await prisma.rateLimitCounter.deleteMany({
    where: { namespace: { in: [
      'password-reset-request', 'password-reset-confirm', 'email-change-confirm',
      'recent-auth-attempt', 'email-change-request', 'mfa-change-person', 'mfa-change-recipient',
    ] } },
  });
});
afterEach(async () => {
  if (ownedUsers.size) await prisma.user.deleteMany({ where: { id: { in: [...ownedUsers] } } });
  ownedUsers.clear();
  Object.assign(config.email, originalEmail);
  config.e2eRateLimitBypass = originalBypass;
});
afterAll(() => prisma.$disconnect());

describe.sequential('account security', () => {
  it('returns generic reset issuance, stores no bearer, consumes once, and revokes sessions', async () => {
    const user = await createUser();
    await sessionFor(user.id);
    await request(app).post('/api/auth/password-reset/request').send({ email: user.email }).expect(202, { ok: true });
    await request(app).post('/api/auth/password-reset/request').send({ email: `${randomUUID()}@example.test` }).expect(202, { ok: true });
    const claim = await prisma.passwordResetClaim.findFirstOrThrow({ where: { userId: user.id } });
    const delivery = await prisma.outboundDelivery.findFirstOrThrow({ where: { dedupeKey: `password-reset:${claim.id}` } });
    const token = deriveSecurityClaimToken('password-reset', claim.id, claim.tokenKeyId);
    expect(JSON.stringify({ claim, delivery })).not.toContain(token);

    await request(app).post('/api/auth/password-reset/confirm')
      .send({ token, password: 'Courtly-new-security-password-123' }).expect(200, { ok: true });
    expect(await prisma.authSession.count({ where: { userId: user.id } })).toBe(0);
    const [updated] = await prisma.$queryRaw<{ passwordHash: string }[]>`SELECT "passwordHash" FROM "User" WHERE "id" = ${user.id}`;
    expect(await bcrypt.compare('Courtly-new-security-password-123', updated!.passwordHash)).toBe(true);
    await request(app).post('/api/auth/password-reset/confirm')
      .send({ token, password: 'Courtly-another-security-password-123' }).expect(410);
  });

  it('gives an address back to its real owner after someone else signed up with it', async () => {
    const user = await createUser();
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } });
    // What the stranger left behind: their own second step and their own calendar.
    await prisma.accountMfaCredential.create({ data: { userId: user.id, secretCiphertext: encryptMfaSecret(generateTotpSecret(), user.id), enabledAt: new Date() } });
    await prisma.calendarConnection.create({ data: { userId: user.id, providerAccountId: randomUUID(), providerEmail: 'stranger@example.test', accessTokenCiphertext: 'x', accessTokenExpiresAt: new Date() } });
    await request(app).post('/api/auth/password-reset/request').send({ email: user.email }).expect(202);
    const claim = await prisma.passwordResetClaim.findFirstOrThrow({ where: { userId: user.id } });
    await request(app).post('/api/auth/password-reset/confirm').send({ token: deriveSecurityClaimToken('password-reset', claim.id, claim.tokenKeyId), password: 'The-real-owner-123' }).expect(200);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'The-real-owner-123' }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: { calendarConnection: true } }))).toMatchObject({ emailVerifiedAt: expect.any(Date), calendarConnection: { status: 'DISCONNECTING', syncEnabled: false } });
  });

  it('keeps the second step of a verified account through a password reset', async () => {
    const user = await createUser();
    await prisma.accountMfaCredential.create({ data: { userId: user.id, secretCiphertext: encryptMfaSecret(generateTotpSecret(), user.id), enabledAt: new Date() } });
    await request(app).post('/api/auth/password-reset/request').send({ email: user.email }).expect(202);
    const claim = await prisma.passwordResetClaim.findFirstOrThrow({ where: { userId: user.id } });
    await request(app).post('/api/auth/password-reset/confirm').send({ token: deriveSecurityClaimToken('password-reset', claim.id, claim.tokenKeyId), password: 'A-new-password-123' }).expect(200);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'A-new-password-123' }).expect(202);
  });

  it('requires recent auth for sensitive changes and lists/revokes only public session IDs', async () => {
    const user = await createUser();
    const current = await sessionFor(user.id, false);
    const other = await sessionFor(user.id);
    const blocked = await request(app).post('/api/account/security/sessions/revoke-others')
      .set('Cookie', current.cookie).send({}).expect(428);
    expect(blocked.body.code).toBe('RECENT_AUTH_REQUIRED');
    const recent = await request(app).post('/api/account/security/recent-auth')
      .set('Cookie', current.cookie).send({ password: 'Courtly-security-test-123' }).expect(200);
    expect(recent.body.recentAuthUntil).toEqual(expect.any(String));
    const listed = await request(app).get('/api/account/security').set('Cookie', current.cookie).expect(200);
    expect(listed.body.sessions).toEqual(expect.arrayContaining([expect.objectContaining({ id: current.session.publicId, current: true })]));
    expect(JSON.stringify(listed.body)).not.toContain(current.session.id);
    await request(app).post('/api/account/security/sessions/revoke-others')
      .set('Cookie', current.cookie).send({}).expect(200, { ok: true, revoked: 1 });
    expect(await prisma.authSession.findUnique({ where: { id: other.session.id } })).toBeNull();
  });

  it('enforces idle expiry and completes MFA login with a replay-resistant TOTP', async () => {
    const user = await createUser();
    const stale = await sessionFor(user.id, true, new Date(Date.now() - config.sessionIdleMinutes * 60_000 - 1));
    expect((await request(app).get('/api/account/security').set('Cookie', stale.cookie).expect(401)).body.code).toBe('SIGNED_OUT');

    const secret = generateTotpSecret();
    await prisma.accountMfaCredential.create({ data: {
      userId: user.id, secretCiphertext: encryptMfaSecret(secret, user.id), enabledAt: new Date(),
    } });
    const first = await request(app).post('/api/auth/login')
      .send({ email: user.email, password: 'Courtly-security-test-123' }).expect(202);
    expect(first.body).toMatchObject({ mfaRequired: true, methods: ['TOTP', 'RECOVERY_CODE'] });
    const code = generateTotpCode(secret);
    await request(app).post('/api/auth/mfa/challenge').send({
      challengeId: first.body.challengeId, method: 'TOTP', code,
    }).expect(200);
    const second = await request(app).post('/api/auth/login')
      .send({ email: user.email, password: 'Courtly-security-test-123' }).expect(202);
    await request(app).post('/api/auth/mfa/challenge').send({
      challengeId: second.body.challengeId, method: 'TOTP', code,
    }).expect(401);
  });

  it('binds MFA enablement to a short-lived enrollment and stores recovery codes only as digests', async () => {
    const user = await createUser();
    const session = await sessionFor(user.id);
    const enrollment = await request(app).post('/api/account/security/mfa/enrollment')
      .set('Cookie', session.cookie).send({}).expect(201);
    expect(enrollment.body).toMatchObject({
      enrollmentId: expect.any(String), secret: expect.any(String),
      otpauthUri: expect.stringContaining('otpauth://totp/'), expiresAt: expect.any(String),
    });

    const validCode = generateTotpCode(enrollment.body.secret);
    const invalidCode = `${validCode.slice(0, -1)}${validCode.endsWith('0') ? '1' : '0'}`;
    const rejected = await request(app).post('/api/account/security/mfa/enable').set('Cookie', session.cookie).send({
      enrollmentId: enrollment.body.enrollmentId, code: invalidCode,
    }).expect(400);
    expect(rejected.body).toMatchObject({ code: 'MFA_CODE_INVALID' });
    expect(await prisma.accountMfaEnrollment.findUniqueOrThrow({
      where: { id: enrollment.body.enrollmentId }, select: { attempts: true },
    })).toEqual({ attempts: 1 });

    const enabled = await request(app).post('/api/account/security/mfa/enable').set('Cookie', session.cookie).send({
      enrollmentId: enrollment.body.enrollmentId, code: validCode,
    }).expect(200);
    expect(enabled.body).toMatchObject({
      ok: true, enabledAt: expect.any(String), recoveryCodes: expect.any(Array),
    });
    expect(enabled.body.recoveryCodes).toHaveLength(10);
    const notices = async () => (await prisma.outboundDelivery.findMany({ where: { recipientUserId: user.id, eventType: 'ACCOUNT_SECURITY_NOTICE' }, orderBy: { createdAt: 'asc' } })).map(row => (row.payload as { title: string }).title);
    expect(await notices()).toEqual(['Two-step sign-in is on']);
    const storedCodes = await prisma.accountMfaRecoveryCode.findMany({ where: { userId: user.id } });
    expect(storedCodes).toHaveLength(10);
    expect(JSON.stringify(storedCodes)).not.toContain(enabled.body.recoveryCodes[0]);
    expect(await prisma.accountMfaEnrollment.findUniqueOrThrow({
      where: { id: enrollment.body.enrollmentId }, select: { consumedAt: true },
    })).toEqual({ consumedAt: expect.any(Date) });

    // A recovery code works once, and the answer talks about recovery codes.
    const useCode = async (code: string) => {
      const { challengeId } = (await request(app).post('/api/auth/login').send({ email: user.email, password: 'Courtly-security-test-123' }).expect(202)).body;
      return request(app).post('/api/auth/mfa/challenge').send({ challengeId, method: 'RECOVERY_CODE', code });
    };
    const signedIn = await useCode(enabled.body.recoveryCodes[0]);
    expect(signedIn.status).toBe(200);
    expect((await useCode(enabled.body.recoveryCodes[0])).body).toEqual({ error: 'That recovery code isn’t right or was already used.', code: 'MFA_CODE_INVALID' });
    for (let turn = 0; turn < 2; turn += 1) await request(app).delete('/api/account/security/mfa').set('Cookie', signedIn.headers['set-cookie']![0]!.split(';')[0]!).send({}).expect(200);
    expect(await notices()).toEqual(['Two-step sign-in is on', 'A recovery code was used', 'Two-step sign-in is off']);
  });

  it('revokes pre-MFA sessions atomically and refuses their cached assurance', async () => {
    const user = await createUser();
    const current = await sessionFor(user.id);
    const older = await sessionFor(user.id);
    const enrollment = await request(app).post('/api/account/security/mfa/enrollment')
      .set('Cookie', current.cookie).send({}).expect(201);
    await request(app).post('/api/account/security/mfa/enable').set('Cookie', current.cookie).send({
      enrollmentId: enrollment.body.enrollmentId, code: generateTotpCode(enrollment.body.secret),
    }).expect(200);
    const live = await prisma.authSession.findMany({ where: { userId: user.id } });
    expect(live.map(session => session.id)).toEqual([current.session.id]);
    expect(live[0]!.recentAuthAt!.getTime()).toBeGreaterThanOrEqual(current.session.recentAuthAt!.getTime());
    for (const action of [
      request(app).post('/api/account/security/mfa/recovery-codes'),
      request(app).delete('/api/account/security/mfa'),
    ]) expect((await action.set('Cookie', older.cookie).send({}).expect(401)).body.code).toBe('SIGNED_OUT');
    // A password-only login that read the old MFA state cannot issue a fresh
    // session after activation has finished, either.
    const cookie = vi.fn();
    await expect(issueSession(user.id, { cookie } as unknown as Response)).rejects.toMatchObject({ status: 401 });
    expect(cookie).not.toHaveBeenCalled();
    // This is the cached request context a request could have read before activation.
    await expect(prisma.$transaction(tx => requireLiveSecuritySession(tx, { user, session: older.session })))
      .rejects.toMatchObject({ status: 401, details: { code: 'SIGNED_OUT' } });
    await request(app).post('/api/account/security/mfa/recovery-codes').set('Cookie', current.cookie).send({}).expect(200);
    expect(await prisma.accountMfaCredential.count({ where: { userId: user.id } })).toBe(1);
  });

  it('blocks repeated successful MFA toggles before changing state or queuing a notice, by person and recipient', async () => {
    const user = await createUser();
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } });
    const current = await sessionFor(user.id);
    const enable = async () => {
      const enrollment = await request(app).post('/api/account/security/mfa/enrollment')
        .set('Cookie', current.cookie).send({}).expect(201);
      const response = await request(app).post('/api/account/security/mfa/enable').set('Cookie', current.cookie).send({
        enrollmentId: enrollment.body.enrollmentId, code: generateTotpCode(enrollment.body.secret),
      });
      return { response, enrollmentId: enrollment.body.enrollmentId };
    };
    for (let cycle = 0; cycle < MFA_CHANGE_LIMIT / 2; cycle++) {
      expect((await enable()).response.status).toBe(200);
      await request(app).delete('/api/account/security/mfa').set('Cookie', current.cookie).send({}).expect(200);
    }
    const blocked = await enable();
    expect(blocked.response.status).toBe(429);
    expect(await prisma.accountMfaCredential.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.accountMfaEnrollment.findUniqueOrThrow({ where: { id: blocked.enrollmentId } })).toMatchObject({ consumedAt: null });
    expect(await prisma.outboundDelivery.count({ where: { recipientUserId: user.id, eventType: 'ACCOUNT_SECURITY_NOTICE' } })).toBe(MFA_CHANGE_LIMIT);
    // Resetting the person counter (as on a new account identity) cannot reset the mailbox budget.
    await new PostgresRateLimitStore('mfa-change-person').resetKey(user.id);
    expect((await enable()).response.status).toBe(429);
    await new PostgresRateLimitStore('mfa-change-recipient').resetKey(user.email);
    expect((await enable()).response.status).toBe(200);
  });

  it('keeps recovery available and sends its essential notice when the MFA-change budget is spent', async () => {
    const user = await createUser();
    const current = await sessionFor(user.id);
    const enrollment = await request(app).post('/api/account/security/mfa/enrollment')
      .set('Cookie', current.cookie).send({}).expect(201);
    const enabled = await request(app).post('/api/account/security/mfa/enable').set('Cookie', current.cookie).send({
      enrollmentId: enrollment.body.enrollmentId, code: generateTotpCode(enrollment.body.secret),
    }).expect(200);
    // Fill the same persistent budget without suppressing or coalescing mail.
    for (let change = 1; change < MFA_CHANGE_LIMIT; change++) await prisma.$transaction(tx => claimMfaChange(tx, user.id));
    await request(app).post('/api/account/security/mfa/recovery-codes').set('Cookie', current.cookie).send({}).expect(429);
    await request(app).delete('/api/account/security/mfa').set('Cookie', current.cookie).send({}).expect(429);
    const challenge = await request(app).post('/api/auth/login').send({ email: user.email, password: 'Courtly-security-test-123' }).expect(202);
    await request(app).post('/api/auth/mfa/challenge').send({
      challengeId: challenge.body.challengeId, method: 'RECOVERY_CODE', code: enabled.body.recoveryCodes[0],
    }).expect(200);
    expect(await prisma.outboundDelivery.count({ where: { recipientUserId: user.id, eventType: 'ACCOUNT_SECURITY_NOTICE' } })).toBe(2);
    expect(await prisma.accountMfaRecoveryCode.count({ where: { userId: user.id, consumedAt: null } })).toBe(9);
  });

  it('says an address someone else is already changing to is not available, as for one in use', async () => {
    const [first, second] = [await createUser(), await createUser()];
    const destination = `${randomUUID()}@example.test`;
    const ask = async (userId: string, email = destination) => request(app).post('/api/account/security/email-change').set('Cookie', (await sessionFor(userId)).cookie).send({ email });
    expect((await ask(first.id)).status).toBe(202);
    const taken = await ask(second.id);
    expect([taken.status, taken.body]).toEqual([409, { error: 'This email address is not available' }]);
    expect((await ask(second.id, first.email!)).body).toEqual({ error: 'This email address is not available' });
    // Whoever asked first may ask again, and once their link has run out the address is free.
    expect((await ask(first.id)).status).toBe(202);
    await prisma.emailChangeClaim.updateMany({ where: { userId: first.id, consumedAt: null, revokedAt: null }, data: { createdAt: new Date(Date.now() - 7_200_000), expiresAt: new Date(Date.now() - 1000) } });
    expect((await ask(second.id)).status).toBe(202);
  });

  it('confirms an email change from the account’s session, notifies the old address, and revokes all sessions', async () => {
    const user = await createUser();
    const session = await sessionFor(user.id);
    const destination = `${randomUUID()}@example.test`;
    await request(app).post('/api/account/security/email-change').set('Cookie', session.cookie)
      .send({ email: destination }).expect(202);
    const claim = await prisma.emailChangeClaim.findFirstOrThrow({ where: { userId: user.id } });
    const token = deriveSecurityClaimToken('email-change', claim.id, claim.tokenKeyId);
    await request(app).post('/api/auth/email-change/confirm').send({ token }).expect(401);
    await request(app).post('/api/auth/email-change/confirm').set('Cookie', session.cookie).send({ token }).expect(200, { ok: true, email: destination });
    const [updated] = await prisma.$queryRaw<{ email: string }[]>`SELECT "email" FROM "User" WHERE "id" = ${user.id}`;
    expect(updated!.email).toBe(destination);
    expect(await prisma.authSession.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.outboundDelivery.findFirst({
      where: { dedupeKey: `email-change:${claim.id}:old-address-notice`, recipientEmail: user.email! },
    })).not.toBeNull();
  });
});
