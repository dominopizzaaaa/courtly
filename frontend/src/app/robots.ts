import type { MetadataRoute } from 'next';
import { siteOrigin } from '../lib/site';

// Private pages are not listed here on purpose: a crawler must be able to read
// a page to see its `noindex`, and a blocked URL can still appear in results.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: '/api/' },
    sitemap: new URL('/sitemap.xml', siteOrigin()).toString(),
  };
}
