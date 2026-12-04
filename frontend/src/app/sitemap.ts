import type { MetadataRoute } from 'next';
import { publicApi } from '../lib/backend';
import type { ClubCard, Page } from '../lib/contract';
import { PUBLIC_PAGE_PATHS, siteOrigin } from '../lib/site';

export const revalidate = 3600;
const MAX_PAGES = 20;

/** Every live club. Without an answer the sitemap still lists Courtly's own pages. */
async function clubPaths() {
  const slugs: string[] = [];
  try {
    let cursor: string | null = null;
    for (let turn = 0; turn < MAX_PAGES; turn += 1) {
      const page: Page<ClubCard> | null = await publicApi<Page<ClubCard>>(`/clubs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { revalidate });
      slugs.push(...(page?.items.map(club => club.slug) ?? []));
      cursor = page?.nextCursor ?? null;
      if (!cursor) break;
    }
  } catch { /* Keep what we have. */ }
  return slugs.map(slug => `/c/${slug}`);
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteOrigin();
  return [...PUBLIC_PAGE_PATHS, ...await clubPaths()].map(path => ({ url: new URL(path, origin).toString() }));
}
