import { Router } from 'express';
import { accountCoachRequestsRouter, teamCoachRequestsRouter } from './coach-requests.js';
import { coachTiersRouter } from './coach-tiers.js';
import { catalogueRouter } from './catalogue.js';
import { createClubRouter } from './create.js';
import { imagesRouter, publicImagesRouter } from './images.js';
import { accountInvitesRouter, publicInvitesRouter, teamInvitesRouter } from './invites.js';
import { outletsRouter } from './outlets.js';
import { settingsRouter } from './settings.js';
import { siteRouter } from './site.js';
import { teamRouter } from './team.js';

/** Club site, setup, catalogue, team and invitations. Mounted by app.ts. */

/** Under /api/public. No sign-in; use optionalAuth where a signed-in person sees more. */
export const clubsPublicRouter = Router().use(siteRouter, publicImagesRouter, publicInvitesRouter);
/** Under /api. Always signed in. Use requireLiveClub on player routes with :slug. */
export const clubsAccountRouter = Router().use(createClubRouter, accountInvitesRouter, accountCoachRequestsRouter);
/** Under /api/clubs/:slug/manage, after requireTeam. Add requirePermission per route. */
export const clubsTeamRouter = Router({ mergeParams: true }).use(settingsRouter, imagesRouter, outletsRouter, catalogueRouter, coachTiersRouter, teamRouter, teamInvitesRouter, teamCoachRequestsRouter);
