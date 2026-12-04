import { Router } from 'express';

/** Credits, purchases, players and coach pay. Mounted by app.ts. */

/** Under /api/public. No sign-in; use optionalAuth where a signed-in person sees more. */
export const moneyPublicRouter = Router();
/** Under /api. Always signed in. Use requireLiveClub on player routes with :slug. */
export const moneyAccountRouter = Router();
/** Under /api/clubs/:slug/manage, after requireTeam. Add requirePermission per route. */
export const moneyTeamRouter = Router({ mergeParams: true });
