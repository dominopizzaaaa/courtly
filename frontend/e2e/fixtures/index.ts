import { createServer, request as forwardRequest, type Server } from 'node:http';
import { expect, request, type Page } from '@playwright/test';
import type { ClassSession, ClubSite, StaffBookingInput } from '../../src/lib/contract';
import { atClubMinute } from '../../src/lib/utils';
import { CLUB_SLUG } from './club';
import { FakeApi } from './fake-api';
import { clubDay, sampleOwner } from './pages';

/**
 * Two ways to run the browser journeys.
 *
 * E2E_FIXTURES=1: the endpoints in FakeApi are answered here. The browser's
 * calls are caught by Playwright. The pages Next.js renders itself need a real
 * address, so start the site with BACKEND_URL=http://127.0.0.1:4141 and this
 * file serves the public club there, passing everything else to the real API.
 *
 * Otherwise every request reaches the real API with the seeded sample club.
 */
export const usesFixtures = process.env.E2E_FIXTURES === '1';
const RENDER_PORT = Number(process.env.E2E_FIXTURE_PORT || 4141);
const realApi = process.env.E2E_API_URL || 'http://127.0.0.1:4140';

export async function installFakeApi(page: Page): Promise<FakeApi | null> {
  if (!usesFixtures) return null;
  const fake = new FakeApi();
  await page.route(url => FakeApi.owns(url.pathname), route => {
    const request = route.request();
    const { status, body } = fake.handle(request.method(), new URL(request.url()), request.postData() ? request.postDataJSON() : null);
    return route.fulfill({ status, json: body });
  });
  return fake;
}

/** What Next.js asks while rendering a page. */
export async function serveRenderedPages(): Promise<Server | null> {
  if (!usesFixtures) return null;
  const fake = new FakeApi();
  const server = createServer((request, response) => {
    const url = new URL(request.url!, `http://127.0.0.1:${RENDER_PORT}`);
    const answer = (status: number, body: unknown) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
    if (FakeApi.owns(url.pathname)) { const { status, body } = fake.handle('GET', url, null); answer(status, body); return; }
    const upstream = forwardRequest(new URL(url.pathname + url.search, realApi), { method: request.method, headers: request.headers }, real => {
      response.writeHead(real.statusCode ?? 502, real.headers);
      real.pipe(response);
    });
    upstream.on('error', () => answer(502, {}));
    request.pipe(upstream);
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(RENDER_PORT, '127.0.0.1', resolve); });
  return server;
}

/** The seeded club has a class but no dates. With the real API, its owner adds
 * two weeks of them once, as a club would. */
export async function ensureClassDates(baseURL: string) {
  if (usesFixtures) return;
  const api = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
  try {
    const upcoming: ClassSession[] = await (await api.get(`/api/public/clubs/${CLUB_SLUG}/classes?from=${clubDay(0)}&days=14`)).json();
    if (upcoming.some(session => session.placesLeft > 0 && session.startAt > new Date(Date.now() + 2 * 86_400_000).toISOString())) return;
    const club: ClubSite = await (await api.get(`/api/public/clubs/${CLUB_SLUG}`)).json();
    expect((await api.post('/api/auth/login', { data: sampleOwner })).ok()).toBe(true);
    const type = club.classTypes[0]!;
    const outlet = club.outlets[0]!;
    const table = outlet.floors.flatMap(floor => floor.tables).at(-1)!;
    const data: StaffBookingInput = {
      kind: 'CLASS', classTypeId: type.id, memberId: club.coaches[0]!.memberId, outletId: outlet.id, tableIds: [table.id],
      startAt: atClubMinute(clubDay(5), 14 * 60, club.timezone).toISOString(), weeks: 2, notes: '',
    };
    expect((await api.post(`/api/clubs/${CLUB_SLUG}/manage/bookings`, { data })).ok()).toBe(true);
  } finally { await api.dispose(); }
}
