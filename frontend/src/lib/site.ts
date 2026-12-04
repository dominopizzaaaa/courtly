import { POLICY_DOCUMENTS } from './policies';

export const SITE_DESCRIPTION = 'Courtly helps racket-sport clubs run classes, coaches keep their schedule, and players and parents book sessions in one place.';

/**
 * The public address of the web app, used for share links, the sitemap and the
 * canonical URL. Read at build time for prerendered pages, so redeploy after a
 * change. A missing or malformed value falls back instead of failing the build.
 */
export function siteOrigin(env: Record<string, string | undefined> = process.env): URL {
  for (const value of [env.PUBLIC_APP_ORIGIN, env.VERCEL_PROJECT_PRODUCTION_URL]) {
    const candidate = value?.trim();
    if (!candidate) continue;
    try {
      const url = new URL(/^https?:\/\//iu.test(candidate) ? candidate : `https://${candidate}`);
      return new URL(url.origin);
    } catch {
      // Try the next source.
    }
  }
  return new URL('http://localhost:3000');
}

/** Pages anyone may read without signing in, and that should appear in search results. */
export const PUBLIC_PAGE_PATHS: readonly string[] = [
  '/', '/signup', '/login', '/legal', ...POLICY_DOCUMENTS.map(document => document.path), '/security',
];

/** Session cookie names set by the API: the host-only production name, then the local one. */
export const SESSION_COOKIE_NAMES = ['__Host-courtly_session', 'courtly_session'] as const;

/**
 * Decide what `/` shows before anything reaches the browser.
 *
 * A session cookie means the person is probably signed in, so they get the app
 * with no landing page first; the app still checks the session and sends an
 * expired one to sign in. A deep link such as `/?tab=alerts` always means the
 * app, so a signed-out person following it is asked to sign in.
 */
export function homeDestination(
  hasCookie: (name: string) => boolean,
  query: { tab?: unknown; view?: unknown },
): 'app' | 'landing' {
  return query.tab !== undefined || query.view !== undefined || SESSION_COOKIE_NAMES.some(hasCookie) ? 'app' : 'landing';
}
