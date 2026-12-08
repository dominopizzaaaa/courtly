import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import robots from '../src/app/robots';
import sitemap from '../src/app/sitemap';
import { PUBLIC_PAGE_PATHS, siteOrigin } from '../src/lib/site';

const src = join(process.cwd(), 'src');
const sources = (readdirSync(src, { recursive: true }) as string[]).filter(path => /\.tsx?$/u.test(path));
/** A page file, whether or not it sits in the (site) group. */
const pageFile = (path: string) => [join(src, 'app', path, 'page.tsx'), join(src, 'app', '(site)', path, 'page.tsx')].find(existsSync);
afterEach(() => { vi.unstubAllGlobals(); });

describe('public site address', () => {
  it('prefers the configured origin and drops any path', () => {
    expect(siteOrigin({ PUBLIC_APP_ORIGIN: ' https://courtly.example/app/ ' }).href).toBe('https://courtly.example/');
    expect(siteOrigin({ VERCEL_PROJECT_PRODUCTION_URL: 'courtly.vercel.app' }).href).toBe('https://courtly.vercel.app/');
  });

  it('falls back instead of failing the build', () => {
    expect(siteOrigin({}).href).toBe('http://localhost:3000/');
    expect(siteOrigin({ PUBLIC_APP_ORIGIN: 'https://', VERCEL_PROJECT_PRODUCTION_URL: 'courtly.vercel.app' }).href).toBe('https://courtly.vercel.app/');
  });
});

describe('search engines', () => {
  it('lists only public pages that exist', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    expect(await sitemap()).toHaveLength(PUBLIC_PAGE_PATHS.length);
    for (const path of PUBLIC_PAGE_PATHS) {
      const page = pageFile(path);
      expect(page, path).toBeDefined();
      expect(readFileSync(page!, 'utf8'), path).not.toContain('index: false');
    }
  });

  it('adds every live club to the sitemap, page by page', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('cursor=two')
      ? { items: [{ slug: 'second-club' }], nextCursor: null } : { items: [{ slug: 'first-club' }], nextCursor: 'two' })));
    const urls = (await sitemap()).map(entry => new URL(entry.url).pathname);
    expect(urls.slice(-2)).toEqual(['/c/first-club', '/c/second-club']);
  });

  it('leaves private pages crawlable so their noindex can be read', () => {
    expect(robots().rules).toEqual({ userAgent: '*', allow: '/', disallow: '/api/' });
    for (const page of ['manage/[slug]/layout.tsx', '(site)/account/layout.tsx', '(site)/bookings/page.tsx', '(site)/coaching/page.tsx', '(site)/bookings/[placeId]/page.tsx', '(site)/bookings/[placeId]/move/page.tsx', '(site)/c/[slug]/confirm/page.tsx', '(site)/notifications/page.tsx', 'auth/mfa/page.tsx', 'forgot-password/page.tsx', 'reset-password/page.tsx']) {
      expect(readFileSync(join(src, 'app', page), 'utf8'), page).toContain('index: false');
    }
  });
});

describe('code that small pages must not download', () => {
  const read = (path: string) => readFileSync(join(src, path), 'utf8');

  it('keeps the logo free of other code', () => {
    expect(read('components/courtly-logo.tsx')).not.toMatch(/^import /mu);
  });

  it('never loads Stripe or the map editor with a player page', () => {
    for (const path of sources.filter(path => !/components\/(?:money|payments|manage)|app\/manage/u.test(path))) expect(read(path), path).not.toMatch(/from '@stripe\//u);
    for (const path of sources.filter(path => /^(?:app\/\(site\)|components\/(?:booking|club|home|account|auth))/u.test(path))) expect(read(path), path).not.toMatch(/map-editor/u);
  });

  it('never puts a typed name or note in an address', () => {
    expect(read('lib/booking/choices.ts')).not.toMatch(/guest|note:/iu);
  });
});
