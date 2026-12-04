import { Router } from 'express';

/** Booking, moving, cancelling, staff calendar. Mounted by app.ts. */

/** Under /api/public. No sign-in; use optionalAuth where a signed-in person sees more. */
export const bookingsPublicRouter = Router();
/** Under /api. Always signed in. Use requireLiveClub on player routes with :slug. */
export const bookingsAccountRouter = Router();
/** Under /api/clubs/:slug/manage, after requireTeam. Add requirePermission per route. */
export const bookingsTeamRouter = Router({ mergeParams: true });
