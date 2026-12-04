import { cache } from 'react';
import { notFound } from 'next/navigation';
import { publicApi } from './backend';
import type { ClubSite } from './contract';

/** A live club, read once per request however many components ask for it. */
export const loadClubSite = cache(async (slug: string): Promise<ClubSite> => {
  const club = /^[a-z0-9-]{1,80}$/u.test(slug) ? await publicApi<ClubSite>(`/clubs/${slug}`) : null;
  if (!club || club.status !== 'LIVE') notFound();
  return club;
});
