import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from './db.js';
import type { EmailProvider } from './email-provider.js';
import { EmailProviderError } from './email-provider.js';
import { renderTransactionalEmail, type EmailTemplatePayload, type TransactionalEmailEvent } from './email-templates.js';
import {
  deriveEmailVerificationToken,
  emailVerificationTokenDigest,
  emailVerificationUrl,
} from './email-verification-token.js';
import { deriveClubInvitationToken, clubInvitationUrl, invitationTokenDigest } from './invitation-token.js';
import { deliveryGuardFrom, suppressionFor, type GuardDb } from './outbound-guards.js';
import {
  deriveSecurityClaimToken, emailChangeUrl, passwordResetUrl, securityTokenDigest,
} from './account-security-crypto.js';

export type ClaimedDelivery = { id: string; eventType: string; recipientEmail: string; recipientName: string; payload: unknown; attempts: number; leaseToken: string; recipientUserId?: string | null; businessId?: string | null; bookingId?: string | null };
export type DeliveryDb = GuardDb & Pick<PrismaClient, '$queryRaw' | 'outboundDelivery' | 'emailVerificationClaim' | 'passwordResetClaim' | 'emailChangeClaim' | 'clubInvite'>;
const defaultDb: DeliveryDb = prisma;
const maxAttempts = 8;
const maxDelayMs = 24 * 60 * 60_000;
const baseDelays = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 12 * 60 * 60_000];

export function retryDelayMs(attempts: number, random = Math.random) {
  const base = baseDelays[Math.min(Math.max(0, attempts), baseDelays.length - 1)] ?? maxDelayMs;
  return Math.min(maxDelayMs, Math.round(base * (0.8 + random() * 0.4)));
}

export async function claimOutboundDeliveries(db: DeliveryDb = defaultDb, limit = 25, leaseMs = 60_000) {
  const leaseToken = randomUUID();
  const rows = await db.$queryRaw<Omit<ClaimedDelivery, 'leaseToken'>[]>(Prisma.sql`
    WITH candidates AS (
      SELECT "id" FROM "OutboundDelivery"
      WHERE "channel" = 'EMAIL' AND "status" IN ('QUEUED', 'SENDING')
        AND "availableAt" <= CURRENT_TIMESTAMP
        AND ("leasedUntil" IS NULL OR "leasedUntil" < CURRENT_TIMESTAMP)
      ORDER BY "availableAt" ASC, "createdAt" ASC
      FOR UPDATE SKIP LOCKED LIMIT ${limit}
    )
    UPDATE "OutboundDelivery" AS delivery
    SET "status" = 'SENDING', "leasedUntil" = CURRENT_TIMESTAMP + (${leaseMs} * INTERVAL '1 millisecond'), "leaseToken" = ${leaseToken}, "updatedAt" = CURRENT_TIMESTAMP
    FROM candidates WHERE delivery."id" = candidates."id" RETURNING delivery.*
  `);
  return rows.map(row => ({ ...row, leaseToken }));
}

class SuppressDeliveryError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function payloadOf(delivery: ClaimedDelivery, db: DeliveryDb, now: Date): Promise<EmailTemplatePayload> {
  const payload = delivery.payload && typeof delivery.payload === 'object' ? delivery.payload as Record<string, unknown> : {};
  if (delivery.eventType === 'EMAIL_VERIFICATION') {
    if (typeof payload.claimId !== 'string' || typeof payload.tokenKeyId !== 'string'
      || typeof payload.expiresAt !== 'string') {
      throw new EmailProviderError('Email verification delivery payload is invalid', 'EMAIL_VERIFICATION_DELIVERY_INVALID', false);
    }
    const expiresAt = new Date(payload.expiresAt);
    if (!Number.isFinite(expiresAt.getTime())) {
      throw new EmailProviderError('Email verification delivery payload is invalid', 'EMAIL_VERIFICATION_DELIVERY_INVALID', false);
    }
    const claim = await db.emailVerificationClaim.findUnique({
      where: { id: payload.claimId },
      select: { email: true, expiresAt: true, tokenHash: true, tokenKeyId: true, consumedAt: true, revokedAt: true },
    });
    if (!claim || claim.consumedAt || claim.revokedAt || claim.expiresAt <= now
      || claim.expiresAt.getTime() !== expiresAt.getTime() || claim.email !== delivery.recipientEmail
      || claim.tokenKeyId !== payload.tokenKeyId) {
      throw new SuppressDeliveryError('EMAIL_VERIFICATION_UNAVAILABLE');
    }
    let token: string;
    try { token = deriveEmailVerificationToken(payload.claimId, payload.tokenKeyId); }
    catch {
      throw new EmailProviderError('Email verification token key is unavailable',
        'EMAIL_VERIFICATION_TOKEN_KEY_UNAVAILABLE', true);
    }
    if (emailVerificationTokenDigest(token) !== claim.tokenHash) {
      throw new SuppressDeliveryError('EMAIL_VERIFICATION_TOKEN_MISMATCH');
    }
    return {
      eventType: 'EMAIL_VERIFICATION' as const, recipientName: delivery.recipientName,
      verificationUrl: emailVerificationUrl(token), expiresAt,
    };
  }
  if (delivery.eventType === 'PASSWORD_RESET' || delivery.eventType === 'EMAIL_CHANGE_VERIFICATION') {
    if (typeof payload.claimId !== 'string' || typeof payload.tokenKeyId !== 'string'
      || typeof payload.expiresAt !== 'string') {
      throw new EmailProviderError('Account security delivery payload is invalid', 'ACCOUNT_SECURITY_DELIVERY_INVALID', false);
    }
    const expiresAt = new Date(payload.expiresAt);
    if (!Number.isFinite(expiresAt.getTime())) {
      throw new EmailProviderError('Account security delivery payload is invalid', 'ACCOUNT_SECURITY_DELIVERY_INVALID', false);
    }
    const passwordReset = delivery.eventType === 'PASSWORD_RESET';
    const claim = passwordReset
      ? await db.passwordResetClaim.findUnique({ where: { id: payload.claimId }, select: { email: true, expiresAt: true, tokenHash: true, tokenKeyId: true, consumedAt: true, revokedAt: true } })
      : await db.emailChangeClaim.findUnique({ where: { id: payload.claimId }, select: { newEmail: true, expiresAt: true, tokenHash: true, tokenKeyId: true, consumedAt: true, revokedAt: true } });
    const claimEmail = claim && ('email' in claim ? claim.email : claim.newEmail);
    if (!claim || claim.consumedAt || claim.revokedAt || claim.expiresAt <= now
      || claim.expiresAt.getTime() !== expiresAt.getTime() || claimEmail !== delivery.recipientEmail
      || claim.tokenKeyId !== payload.tokenKeyId) throw new SuppressDeliveryError('ACCOUNT_SECURITY_CLAIM_UNAVAILABLE');
    let token: string;
    try { token = deriveSecurityClaimToken(passwordReset ? 'password-reset' : 'email-change', payload.claimId, payload.tokenKeyId); }
    catch { throw new EmailProviderError('Account security key is unavailable', 'ACCOUNT_SECURITY_KEY_UNAVAILABLE', true); }
    if (securityTokenDigest(token) !== claim.tokenHash) throw new SuppressDeliveryError('ACCOUNT_SECURITY_TOKEN_MISMATCH');
    return passwordReset
      ? { eventType: 'PASSWORD_RESET' as const, recipientName: delivery.recipientName, resetUrl: passwordResetUrl(token), expiresAt }
      : { eventType: 'EMAIL_CHANGE_VERIFICATION' as const, recipientName: delivery.recipientName, confirmationUrl: emailChangeUrl(token), expiresAt };
  }
  if (delivery.eventType === 'CLUB_INVITATION') {
    const { invitationId, tokenKeyId } = payload;
    if (typeof invitationId !== 'string' || typeof tokenKeyId !== 'string') {
      throw new EmailProviderError('Club invitation delivery payload is invalid', 'INVITATION_DELIVERY_INVALID', false);
    }
    const invite = await db.clubInvite.findUnique({ where: { id: invitationId }, include: { business: { select: { name: true } } } });
    if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt <= now || invite.email !== delivery.recipientEmail) {
      throw new SuppressDeliveryError('INVITATION_UNAVAILABLE');
    }
    let token: string;
    try { token = deriveClubInvitationToken(invitationId, tokenKeyId); }
    catch { throw new EmailProviderError('Invitation token key is unavailable', 'INVITATION_TOKEN_KEY_UNAVAILABLE', true); }
    if (invitationTokenDigest(token) !== invite.tokenHash) throw new SuppressDeliveryError('INVITATION_TOKEN_MISMATCH');
    return {
      eventType: 'CLUB_INVITATION' as const, isCoach: invite.isCoach, recipientName: delivery.recipientName,
      clubName: invite.business.name, invitationUrl: clubInvitationUrl(token), expiresAt: invite.expiresAt,
    };
  }
  const guard = deliveryGuardFrom(payload);
  if (guard) {
    const reason = await suppressionFor(db, delivery, guard);
    if (reason) throw new SuppressDeliveryError(reason);
  }
  return { eventType: delivery.eventType as TransactionalEmailEvent, recipientName: delivery.recipientName,
    title: String(payload.title ?? 'Courtly update'), message: String(payload.message ?? ''),
    actionUrl: typeof payload.actionUrl === 'string' ? payload.actionUrl : undefined,
    actionLabel: typeof payload.actionLabel === 'string' ? payload.actionLabel : undefined };
}

/** A short wait the provider asks for is waited out in the same pass; a longer
 * one, or a provider that keeps asking, puts the batch back for later. */
const RATE_LIMIT_WAIT_MS = 1_000;
const MAX_WAIT_IN_PASS_MS = 5_000;
const WAITS_IN_A_ROW = 3;
/** Long enough not to hammer a provider that refuses our key, short enough that
 * mail flows soon after the key is fixed. */
const UNAUTHORISED_BACKOFF_MS = 10 * 60_000;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function processOutboundDeliveries(options: { provider: EmailProvider; from: { email: string; name: string }; replyTo?: string; db?: DeliveryDb; limit?: number; now?: () => Date; random?: () => number; until?: number; minIntervalMs?: number; wait?: (ms: number) => Promise<unknown> }) {
  if (options.provider.kind === 'disabled') return 0;
  const db = options.db ?? defaultDb;
  const wait = options.wait ?? sleep;
  const jobs = await claimOutboundDeliveries(db, options.limit);
  let lastSentAt = 0;
  let waitsInARow = 0;
  for (let index = 0; index < jobs.length; index += 1) {
    const job = jobs[index]!;
    if (options.until && Date.now() >= options.until) {
      // Out of time. None of these was handed to the provider, so give them back
      // untouched: left leased, the next run (the same pass sends email again
      // last) could not take them, and on a host without timers they would wait
      // for the next pass.
      await db.outboundDelivery.updateMany({
        where: { id: { in: jobs.slice(index).map(left => left.id) }, leaseToken: job.leaseToken, status: 'SENDING' },
        data: { status: 'QUEUED', leasedUntil: null, leaseToken: null },
      });
      break;
    }
    // Keep under the provider's rate, rather than spend tries on its refusals.
    const gap = (options.minIntervalMs ?? 0) - (Date.now() - lastSentAt);
    if (gap > 0) await wait(gap);
    lastSentAt = Date.now();
    try {
      const rendered = renderTransactionalEmail(await payloadOf(job, db, options.now?.() ?? new Date()));
      const receipt = await options.provider.send({ deliveryId: job.id, to: { email: job.recipientEmail, name: job.recipientName }, from: options.from, replyTo: options.replyTo, ...rendered });
      await db.outboundDelivery.updateMany({ where: { id: job.id, leaseToken: job.leaseToken, status: 'SENDING' }, data: { status: 'ACCEPTED', attempts: { increment: 1 }, acceptedAt: receipt.acceptedAt, providerMessageId: receipt.providerMessageId, leasedUntil: null, leaseToken: null, lastErrorCode: null, lastErrorAt: null } });
      waitsInARow = 0;
    } catch (error) {
      if (error instanceof EmailProviderError && error.refusesAll) {
        const pause = error.refusesAll === 'RATE_LIMITED' ? error.retryAfterMs ?? RATE_LIMIT_WAIT_MS : UNAUTHORISED_BACKOFF_MS;
        if (error.refusesAll === 'RATE_LIMITED' && pause <= MAX_WAIT_IN_PASS_MS && waitsInARow < WAITS_IN_A_ROW
          && (!options.until || Date.now() + pause < options.until)) {
          waitsInARow += 1;
          await wait(pause);
          index -= 1;
          continue;
        }
        const now = options.now?.() ?? new Date();
        // Loud, because nothing reaches anyone until it is fixed. The messages
        // keep every try they had.
        console.error(JSON.stringify({ event: 'email_provider_refused', reason: error.refusesAll, code: error.code, queued: jobs.length - index, retryAfterMs: pause }));
        await db.outboundDelivery.updateMany({
          where: { id: { in: jobs.slice(index).map(left => left.id) }, leaseToken: job.leaseToken, status: 'SENDING' },
          data: { status: 'QUEUED', availableAt: new Date(now.getTime() + Math.min(pause, maxDelayMs)), lastErrorCode: error.code, lastErrorAt: now, leasedUntil: null, leaseToken: null },
        });
        // Nothing more this pass: the rest of the queue would be refused too.
        return 0;
      }
      if (error instanceof SuppressDeliveryError) {
        await db.outboundDelivery.updateMany({
          where: { id: job.id, leaseToken: job.leaseToken, status: 'SENDING' },
          data: { status: 'SUPPRESSED', lastErrorCode: error.code, lastErrorAt: options.now?.() ?? new Date(), leasedUntil: null, leaseToken: null },
        });
        continue;
      }
      const failure = error instanceof EmailProviderError ? error : new EmailProviderError('Email delivery failed', 'EMAIL_SEND_FAILED', true);
      const attempts = job.attempts + 1;
      const retry = failure.transient && attempts < maxAttempts;
      const delay = failure.retryAfterMs ?? retryDelayMs(job.attempts, options.random);
      const now = options.now?.() ?? new Date();
      // A retry remains queued with a future availability timestamp. Keeping
      // one durable queue state makes the database constraint and worker
      // recovery rules agree after a process dies or a lease expires.
      await db.outboundDelivery.updateMany({ where: { id: job.id, leaseToken: job.leaseToken, status: 'SENDING' }, data: { status: retry ? 'QUEUED' : 'FAILED', attempts: { increment: 1 }, availableAt: retry ? new Date(now.getTime() + Math.min(delay, maxDelayMs)) : now, failedAt: retry ? null : now, lastErrorCode: failure.code, lastErrorAt: now, leasedUntil: null, leaseToken: null } });
    }
  }
  return jobs.length;
}

export function startOutboundWorker(options: Parameters<typeof processOutboundDeliveries>[0] & { intervalMs?: number }) {
  let running = false; let stopped = false;
  const tick = async () => { if (running || stopped) return; running = true; try { await processOutboundDeliveries(options); } catch (error) { console.error('Outbound worker tick failed', error); } finally { running = false; } };
  const timer = setInterval(() => { void tick(); }, options.intervalMs ?? 30_000); timer.unref(); void tick();
  return () => { stopped = true; clearInterval(timer); };
}
