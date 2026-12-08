import { POLICY_DOCUMENTS } from './policies';

export const SITE_DESCRIPTION = 'Courtly is where table tennis clubs take bookings and players find a table, a class or a coach.';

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
  '/', '/clubs', '/signup', '/login', '/for-clubs', '/for-clubs/signup', '/for-clubs/login', '/legal', ...POLICY_DOCUMENTS.map(document => document.path), '/security',
];
