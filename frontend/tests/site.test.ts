import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import robots from '../src/app/robots';
import sitemap from '../src/app/sitemap';
import { homeDestination, PUBLIC_PAGE_PATHS, siteOrigin } from '../src/lib/site';

const src = join(process.cwd(), 'src');
const sources = (readdirSync(src, { recursive: true }) as string[]).filter(path => /\.tsx?$/u.test(path));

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

describe('what the home address shows', () => {
  const cookies = (...names: string[]) => (name: string) => names.includes(name);
  it('shows the landing page only to a visitor with no session and no deep link', () => {
    expect(homeDestination(cookies(), {})).toBe('landing');
    expect(homeDestination(cookies('other'), {})).toBe('landing');
    expect(homeDestination(cookies('courtly_session'), {})).toBe('app');
    expect(homeDestination(cookies('__Host-courtly_session'), {})).toBe('app');
    expect(homeDestination(cookies(), { tab: 'alerts' })).toBe('app');
  });

  it('uses the cookie names the API sets', () => {
    const config = readFileSync(join(process.cwd(), '../backend/src/config.ts'), 'utf8');
    expect(config).toContain(`sessionCookie: production ? '__Host-courtly_session' : 'courtly_session'`);
  });
});

describe('search engines', () => {
  it('lists only public pages that exist', () => {
    expect(sitemap()).toHaveLength(PUBLIC_PAGE_PATHS.length);
    for (const path of PUBLIC_PAGE_PATHS) {
      const page = join(src, 'app', path, 'page.tsx');
      expect(existsSync(page), page).toBe(true);
      // The home page is indexable for visitors and not for the signed-in app.
      if (path !== '/') expect(readFileSync(page, 'utf8')).not.toContain('index: false');
    }
  });

  it('leaves private pages crawlable so their noindex can be read', () => {
    expect(robots().rules).toEqual({ userAgent: '*', allow: '/', disallow: '/api/' });
    for (const page of ['manage/page.tsx', 'manage/[token]/page.tsx', 'account/layout.tsx', 'family/page.tsx', 'family/handover/page.tsx', 'admin/page.tsx', 'auth/mfa/page.tsx', 'forgot-password/page.tsx', 'reset-password/page.tsx']) {
      expect(readFileSync(join(src, 'app', page), 'utf8'), page).toContain('index: false');
    }
  });
});

describe('code that small pages must not download', () => {
  const read = (path: string) => readFileSync(join(src, path), 'utf8');

  it('takes the logo from its own file', () => {
    for (const path of sources) expect(read(path), path).not.toMatch(/CourtlyLogo[^;]*from ['"]@\/components\/public-booking['"]/u);
    expect(read('components/courtly-logo.tsx')).not.toMatch(/^import /mu);
  });

  it('loads Stripe and the chat screen only on demand', () => {
    const stripe = sources.filter(path => /from '@stripe\//u.test(read(path)));
    expect(stripe).toEqual([join('components', 'student', 'live-checkout-dialog.tsx')]);
    const staticImport = /^import (?!type )[^;]*from '@\/components\/(?:student\/live-checkout-dialog|chat\/chat-inbox)'/mu;
    for (const path of ['components/student-app.tsx', 'components/workspace/app.tsx']) expect(read(path), path).not.toMatch(staticImport);
  });
});
