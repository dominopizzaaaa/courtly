/** Booking, moving, cancelling, staff calendar. Mounted by app.ts, in the
 * order public, signed-in, club team. */
export { bookingsPublicRouter } from './public-routes.js';
export { bookingsAccountRouter } from './player-routes.js';
export { bookingsTeamRouter } from './team-routes.js';
