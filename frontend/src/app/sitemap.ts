import type { MetadataRoute } from 'next';
import { PUBLIC_PAGE_PATHS, siteOrigin } from '../lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();
  return PUBLIC_PAGE_PATHS.map(path => ({ url: new URL(path, origin).toString() }));
}
