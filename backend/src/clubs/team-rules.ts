import type { ClubMember, ClubPermission, Prisma } from '@prisma/client';
import { ALL_PERMISSIONS, can } from '../access.js';
import { HttpError } from '../http.js';
import { listed } from './input.js';

/**
 * Who may give whom access. Members and invitations both go through here, so
 * an invitation cannot hand out more than an edit could.
 *
 * - Only the owner gives or takes TEAM, or touches someone who has it.
 * - Nobody changes the owner's access.
 * - People only give or take what they hold themselves.
 */
type Access = { isCoach: boolean; permissions: ClubPermission[] };
export const permissionList = (permissions: ClubPermission[]) => ALL_PERMISSIONS.filter(permission => permissions.includes(permission));

export function assertMayChangeAccess(actor: ClubMember, before: Access, after: Access) {
  if (actor.isOwner) return;
  const changed = ALL_PERMISSIONS.filter(permission => before.permissions.includes(permission) !== after.permissions.includes(permission));
  if (before.permissions.includes('TEAM') || changed.includes('TEAM')) throw new HttpError(403, 'Only the club’s owner can decide who manages the team.');
  const beyond = changed.filter(permission => !can(actor, permission));
  if (beyond.length) throw new HttpError(403, `You can only give access that you have yourself. Ask the owner about ${listed(beyond.map(permission => permissionWords[permission]))}.`);
}
/** Whether `actor` could send this invitation now: it needs TEAM, and what it
 * gives must be theirs to give. The owner always may. */
export function mayInvite(actor: ClubMember, access: Access) {
  if (!actor.active || !can(actor, 'TEAM')) return false;
  try { assertMayChangeAccess(actor, { isCoach: false, permissions: [] }, access); return true; } catch { return false; }
}
export const assertSomeRole = ({ isCoach, permissions }: Access) => {
  if (!isCoach && !permissions.length) throw new HttpError(400, 'Choose what this person does: coach, or at least one kind of access.');
};

export const permissionWords: Record<ClubPermission, string> = {
  BOOKINGS: 'bookings', PLAYERS: 'players and credits', CATALOGUE: 'tables, classes and prices', MONEY: 'money', TEAM: 'the team', SETTINGS: 'the club page and rules',
};
/** "a coach, with access to bookings and money" */
export const roleWords = ({ isCoach, permissions }: Access) => {
  const access = permissions.length ? `access to ${listed(permissionList(permissions).map(permission => permissionWords[permission]))}` : '';
  return isCoach ? `a coach${access ? `, with ${access}` : ''}` : access ? `staff, with ${access}` : 'no role';
};

/** Whoever is changing the team, as they are now. Call it under lockTeam(): the
 * request was let in before the lock, and their own access may have changed
 * while it waited. */
export async function teamManager(tx: Prisma.TransactionClient, memberId: string) {
  const me = await tx.clubMember.findUniqueOrThrow({ where: { id: memberId } });
  if (!can(me, 'TEAM')) throw new HttpError(403, 'Your access at this club just changed. Reload the page.');
  return me;
}

/** One change to a club's people at a time. */
export const lockTeam = (tx: Prisma.TransactionClient, businessId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`courtly:team:${businessId}`}, 0))`;
