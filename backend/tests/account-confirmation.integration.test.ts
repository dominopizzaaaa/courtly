import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { deriveSecurityClaimToken, encryptMfaSecret, generateTotpSecret } from '../src/account-security-crypto.js';
import { deriveEmailVerificationToken } from '../src/email-verification-token.js';
import { prisma } from '../src/db.js';
import { currentSignupAcceptance } from './helpers/legal.js';

/** Confirming an address needs the emailed link and the account's own session. */
const owned = new Set<string>();
const originalEmail = { ...config.email };
const PASSWORD = 'Squatter-password-123';
beforeEach(() => { config.email.enabled = true; config.email.mode = 'capture'; });
afterEach(async () => {
  vi.restoreAllMocks();
  Object.assign(config.email, originalEmail);
  if (owned.size) await prisma.user.deleteMany({ where: { id: { in: [...owned] } } });
  owned.clear();
});
afterAll(() => prisma.$disconnect());

async function register(email = `victim.${randomUUID()}@example.test`) {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/register').send({ name: 'Someone Else', email, phone: '+65 8123 4567', password: PASSWORD, ...currentSignupAcceptance }).expect(201);
  owned.add(response.body.user.id);
  const claim = await prisma.emailVerificationClaim.findFirstOrThrow({ where: { userId: response.body.user.id } });
  return { agent, userId: response.body.user.id as string, email, token: deriveEmailVerificationToken(claim.id, claim.tokenKeyId) };
}

describe.sequential('confirming an email address', () => {
  it('needs the account’s own session: the link alone proves only the mailbox', async () => {
    // A stranger signs up with someone else's address and attaches their own second step.
    const squatter = await register();
    await prisma.accountMfaCredential.create({ data: { userId: squatter.userId, secretCiphertext: encryptMfaSecret(generateTotpSecret(), squatter.userId), enabledAt: new Date() } });
    // The real owner opens the link while signed out: nothing happens, and the browser is asked to sign in.
    const signedOut = await request(app).post('/api/auth/verify-email').send({ token: squatter.token });
    expect(signedOut.status).toBe(401);
    expect(signedOut.body.code).toBe('SIGNED_OUT');
    // Signed in as someone else: refused, and the link still works for its own account.
    const other = await register();
    const wrong = await other.agent.post('/api/auth/verify-email').send({ token: squatter.token }).expect(403);
    expect(wrong.body.code).toBe('EMAIL_VERIFICATION_OTHER_ACCOUNT');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: squatter.userId }, include: { emailVerificationClaims: true } });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.emailVerificationClaims.every(claim => !claim.consumedAt)).toBe(true);
    // The real owner resets the password from the mailbox: the stranger's second step goes.
    await request(app).post('/api/auth/password-reset/request').send({ email: squatter.email }).expect(202);
    const reset = await prisma.passwordResetClaim.findFirstOrThrow({ where: { userId: squatter.userId } });
    await request(app).post('/api/auth/password-reset/confirm').send({ token: deriveSecurityClaimToken('password-reset', reset.id, reset.tokenKeyId), password: 'The-real-owner-123' }).expect(200);
    expect(await prisma.accountMfaCredential.count({ where: { userId: squatter.userId } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: squatter.userId } })).emailVerifiedAt).not.toBeNull();
  });

  it('confirms from the account’s own session, once', async () => {
    const person = await register();
    const done = await person.agent.post('/api/auth/verify-email').send({ token: person.token }).expect(200);
    expect(done.body.ok).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: person.userId } })).emailVerifiedAt).not.toBeNull();
    await person.agent.post('/api/auth/verify-email').send({ token: person.token }).expect(410);
  });

  it('changes an email only from the session of the account that asked', async () => {
    const person = await register();
    await prisma.authSession.updateMany({ where: { userId: person.userId }, data: { recentAuthAt: new Date() } });
    const destination = `new.${randomUUID()}@example.test`;
    await person.agent.post('/api/account/security/email-change').send({ email: destination }).expect(202);
    const claim = await prisma.emailChangeClaim.findFirstOrThrow({ where: { userId: person.userId } });
    const token = deriveSecurityClaimToken('email-change', claim.id, claim.tokenKeyId);
    expect((await request(app).post('/api/auth/email-change/confirm').send({ token })).body.code).toBe('SIGNED_OUT');
    const other = await register();
    expect((await other.agent.post('/api/auth/email-change/confirm').send({ token }).expect(403)).body.code).toBe('EMAIL_CHANGE_OTHER_ACCOUNT');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: person.userId } })).email).toBe(person.email);
    await person.agent.post('/api/auth/email-change/confirm').send({ token }).expect(200, { ok: true, email: destination });
  });
});

describe.sequential('a sign-in that races a password reset', () => {
  /** The password compare waits until `release` is called, as a slow one would. */
  function holdCompare() {
    let release!: () => void;
    const released = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const comparing = new Promise<void>(resolve => { started = resolve; });
    const real = bcrypt.compare.bind(bcrypt) as (password: string, hash: string) => Promise<boolean>;
    vi.spyOn(bcrypt, 'compare').mockImplementation((async (password: string, hash: string) => {
      const result = await real(password, hash);
      started();
      await released;
      return result;
    }) as typeof bcrypt.compare);
    return { comparing, release };
  }
  async function resetPassword(userId: string, email: string) {
    await request(app).post('/api/auth/password-reset/request').send({ email }).expect(202);
    const claim = await prisma.passwordResetClaim.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: 'desc' } });
    await request(app).post('/api/auth/password-reset/confirm').send({ token: deriveSecurityClaimToken('password-reset', claim.id, claim.tokenKeyId), password: 'Brand-new-password-123' }).expect(200);
  }

  it('leaves no session made with the old password', async () => {
    const person = await register();
    await prisma.authSession.deleteMany({ where: { userId: person.userId } });
    const held = holdCompare();
    const login = request(app).post('/api/auth/login').send({ email: person.email, password: PASSWORD }).then(response => response);
    await held.comparing;
    vi.restoreAllMocks();
    await resetPassword(person.userId, person.email);
    held.release();
    expect((await login).status).toBe(401);
    expect(await prisma.authSession.count({ where: { userId: person.userId } })).toBe(0);
  });

  it('gives no second-step challenge for the old password either', async () => {
    const person = await register();
    await prisma.accountMfaCredential.create({ data: { userId: person.userId, secretCiphertext: encryptMfaSecret(generateTotpSecret(), person.userId), enabledAt: new Date() } });
    await prisma.user.update({ where: { id: person.userId }, data: { emailVerifiedAt: new Date() } });
    const held = holdCompare();
    const login = request(app).post('/api/auth/login').send({ email: person.email, password: PASSWORD }).then(response => response);
    await held.comparing;
    vi.restoreAllMocks();
    await resetPassword(person.userId, person.email);
    held.release();
    expect((await login).status).toBe(401);
    expect(await prisma.mfaLoginChallenge.count({ where: { userId: person.userId, revokedAt: null, consumedAt: null } })).toBe(0);
  });

  it('leaves no session made with the old address after an email change', async () => {
    const person = await register();
    await prisma.authSession.updateMany({ where: { userId: person.userId }, data: { recentAuthAt: new Date() } });
    const destination = `moved.${randomUUID()}@example.test`;
    await person.agent.post('/api/account/security/email-change').send({ email: destination }).expect(202);
    const claim = await prisma.emailChangeClaim.findFirstOrThrow({ where: { userId: person.userId } });
    const held = holdCompare();
    const login = request(app).post('/api/auth/login').send({ email: person.email, password: PASSWORD }).then(response => response);
    await held.comparing;
    vi.restoreAllMocks();
    await person.agent.post('/api/auth/email-change/confirm').send({ token: deriveSecurityClaimToken('email-change', claim.id, claim.tokenKeyId) }).expect(200);
    held.release();
    expect((await login).status).toBe(401);
    expect(await prisma.authSession.count({ where: { userId: person.userId } })).toBe(0);
  });
});
