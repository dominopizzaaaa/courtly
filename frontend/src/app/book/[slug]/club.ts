import { cache } from 'react';
import { isUnknownClubResponse } from '@/components/booking/club-metadata';
import type { PublicBusiness } from '@/lib/types';

export type ClubLookup = { state: 'found'; club: PublicBusiness } | { state: 'missing' } | { state: 'unavailable' };

// The same normalisation as the /api rewrite in next.config.ts.
const rawBackendUrl = (process.env.BACKEND_URL || 'http://127.0.0.1:4000').trim().replace(/\/+$/, '');
const backendUrl = /^https?:\/\//i.test(rawBackendUrl) ? rawBackendUrl : `https://${rawBackendUrl}`;

/**
 * The club behind a booking link, for its title, preview and 404. The visitor's
 * browser still loads the live catalogue itself; `purpose=metadata` keeps this
 * extra read out of the club's page-view count. Any failure other than the
 * API's own "no such club" leaves the page to load, and retry, in the browser.
 */
export const lookUpClub = cache(async (slug: string): Promise<ClubLookup> => {
  try {
    const response = await fetch(`${backendUrl}/api/public/${encodeURIComponent(slug)}?purpose=metadata`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(4_000),
    });
    const body: unknown = await response.json();
    if (response.ok) return { state: 'found', club: body as PublicBusiness };
    return { state: isUnknownClubResponse(response.status, body) ? 'missing' : 'unavailable' };
  } catch {
    return { state: 'unavailable' };
  }
});
