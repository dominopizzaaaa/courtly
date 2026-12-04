import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { config } from './config.js';

export type ClubInvitationKind = 'COACH' | 'STAFF';

/**
 * Invitation links are derived from the invitation's ID, so the outbox can
 * email one without storing it. They reuse the email-verification keyring (both
 * are bearers bound to one address) under their own HMAC context, so neither
 * kind of token can stand in for the other. Acceptance only compares digests,
 * which is why links made from random tokens keep working.
 */
export function deriveClubInvitationToken(
  kind: ClubInvitationKind, invitationId: string, keyId: string,
  keyring: { keys: ReadonlyMap<string, Buffer> } = config.emailVerificationTokens,
) {
  const key = keyring.keys.get(keyId);
  if (!key || key.length !== 32 || !/^[A-Za-z0-9_-]{1,200}$/.test(invitationId)) {
    throw new Error('Invitation token key is unavailable');
  }
  return createHmac('sha256', key)
    .update(`courtly-club-invitation:v1:${kind}:${keyId}:${invitationId}`, 'utf8')
    .digest('base64url');
}

/** A random token, with no key ID, when this deployment cannot email links. */
export function newClubInvitationToken(kind: ClubInvitationKind) {
  const id = randomUUID();
  const { enabled, activeKeyId } = config.emailVerificationTokens;
  return config.email.enabled && enabled
    ? { id, token: deriveClubInvitationToken(kind, id, activeKeyId), tokenKeyId: activeKeyId }
    : { id, token: randomBytes(32).toString('base64url'), tokenKeyId: null };
}

export const invitationTokenDigest = (token: string) => createHash('sha256').update(token).digest('hex');

export function clubInvitationPath(kind: ClubInvitationKind, token: string) {
  const destination = `/account?${kind === 'COACH' ? 'invite' : 'staffInvite'}=${encodeURIComponent(token)}`;
  return `/signup?${new URLSearchParams({ next: destination }).toString()}`;
}

export const clubInvitationUrl = (kind: ClubInvitationKind, token: string) =>
  `${config.publicAppOrigin}${clubInvitationPath(kind, token)}`;
