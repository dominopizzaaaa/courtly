import type { RequestHandler } from 'express';
import type { Business, ClubMember, ClubPermission } from '@prisma/client';
import { prisma } from './db.js';
import { asyncRoute, HttpError, type AuthRequest } from './http.js';

/**
 * Who may do what at a club. The club always comes from the URL and the
 * person's authority is read fresh on every request; nothing is "selected" in
 * the session and nothing is trusted from the browser.
 */
export const ALL_PERMISSIONS = ['BOOKINGS', 'PLAYERS', 'CATALOGUE', 'MONEY', 'TEAM', 'SETTINGS'] as const satisfies readonly ClubPermission[];

type Authority = Pick<ClubMember, 'isOwner' | 'isCoach' | 'permissions' | 'active'>;
export const effectivePermissions = (member: Authority): ClubPermission[] =>
  !member.active ? [] : member.isOwner ? [...ALL_PERMISSIONS] : member.permissions;
export const can = (member: Authority, permission: ClubPermission) => effectivePermissions(member).includes(permission);
/** How a search by `text` may match an email address. Part of one would let
 * someone who may not see emails spell an address out, so without PLAYERS it
 * has to be typed in full. */
export const emailSearch = (member: Authority, text: string) =>
  can(member, 'PLAYERS') ? { contains: text, mode: 'insensitive' as const } : { equals: text, mode: 'insensitive' as const };

/** A player's request to a club that is open to the public. */
export type ClubRequest = AuthRequest & { club: Business };
/** A request by someone who works at the club. */
export type TeamRequest = ClubRequest & { member: ClubMember };

const clubNotFound = () => new HttpError(404, 'Club not found');

/** `:slug` must be a LIVE club. For public pages and player actions. */
export const requireLiveClub: RequestHandler = asyncRoute<ClubRequest>(async (req, _res, next) => {
  const club = await prisma.business.findUnique({ where: { slug: String(req.params.slug) } });
  if (!club || club.status !== 'LIVE') throw clubNotFound();
  req.club = club;
  next();
});

/** The signed-in person must be an active member of `:slug`, whatever its
 * status. Outsiders get the same 404 as a club that does not exist. */
export const requireTeam: RequestHandler = asyncRoute<TeamRequest>(async (req, _res, next) => {
  const found = await prisma.clubMember.findFirst({
    where: { userId: req.auth.user.id, active: true, business: { slug: String(req.params.slug) } }, include: { business: true },
  });
  if (!found) throw clubNotFound();
  const { business, ...member } = found;
  req.club = business; req.member = member;
  next();
});

/** Mount after requireTeam. For what only the club's owner decides, whatever
 * access others were given. `message` says what that is. */
export const requireOwner = (message: string): RequestHandler => (req, _res, next) =>
  next((req as unknown as TeamRequest).member.isOwner ? undefined : new HttpError(403, message));

/** Mount after requireTeam. Any one of the permissions is enough. */
export const requirePermission = (...permissions: ClubPermission[]): RequestHandler => (req, _res, next) => {
  const { member } = req as unknown as TeamRequest;
  next(permissions.some(permission => can(member, permission)) ? undefined
    : new HttpError(403, 'Your role at this club does not include this. Ask the owner to give you access.'));
};
