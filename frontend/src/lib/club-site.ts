import { cache } from 'react';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { publicApi } from './backend';
import type { ClubSite } from './contract';
import { SESSION_COOKIES } from './session-cookie';

/**
 * A club's page, read once per request however many components ask for it. A
 * club that is not live exists only for its own team, so it is asked for again
 * as the person looking. Check `status` before offering anything to book.
 */
export const loadClubSite = cache(async (slug: string): Promise<ClubSite> => {
  const path = `/clubs/${slug}`;
  const club = /^[a-z0-9-]{1,80}$/u.test(slug) ? await publicApi<ClubSite>(path) ?? await asTheViewer(path) : null;
  if (!club) notFound();
  return club;
});

async function asTheViewer(path: string) {
  const jar = await cookies();
  const session = SESSION_COOKIES.flatMap(name => jar.get(name) ?? [])[0];
  return session ? publicApi<ClubSite>(path, { cookie: `${session.name}=${session.value}` }) : null;
}
