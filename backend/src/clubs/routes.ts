import { Router } from 'express';

/** Club site, setup, catalogue, team and invitations. Mounted by app.ts. */

/** Under /api/public. No sign-in; use optionalAuth where a signed-in person sees more. */
export const clubsPublicRouter = Router();
/** Under /api. Always signed in. Use requireLiveClub on player routes with :slug. */
export const clubsAccountRouter = Router();
/** Under /api/clubs/:slug/manage, after requireTeam. Add requirePermission per route. */
export const clubsTeamRouter = Router({ mergeParams: true });
