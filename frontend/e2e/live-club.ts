import { expect, request } from '@playwright/test';

/**
 * A booking page is rendered by the server, which answers 404 for a club the
 * API does not know. A spec that mocks the browser's requests still needs a
 * club that exists; its mocks then replace everything the page shows.
 */
export async function createLiveClubSlug(baseURL: string | undefined) {
  const api = await request.newContext({ baseURL });
  try {
    const demo = await api.post('/api/auth/demo', { data: {} });
    expect(demo.ok(), await demo.text()).toBeTruthy();
    const workspace = await (await api.get('/api/workspace')).json() as { business: { slug: string } };
    return workspace.business.slug;
  } finally {
    await api.dispose();
  }
}
