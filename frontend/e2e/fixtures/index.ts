import { createServer, type Server } from 'node:http';
import type { Page } from '@playwright/test';
import { FakeApi } from './fake-api';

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
    fetch(`${realApi}${url.pathname}${url.search}`).then(async real => answer(real.status, await real.json()), () => answer(502, {}));
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(RENDER_PORT, '127.0.0.1', resolve); });
  return server;
}
