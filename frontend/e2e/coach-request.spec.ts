import { expect, test } from '@playwright/test';
import { expectGoodPage, sampleOwner, samplePlayer } from './fixtures/pages';

/** Runs against the seeded sample club. The player takes the request back at the
 * end, so the journey can run again and the player never becomes a coach. */
test('a player asks to coach here, the club sees the request, and the player takes it back', async ({ page, browser, baseURL, viewport }) => {
  expect((await page.request.post('/api/auth/login', { data: samplePlayer })).ok()).toBe(true);
  await page.goto('/c/sample-club');
  const takeBack = page.getByRole('button', { name: 'Take back my request' });
  const ask = page.getByRole('button', { name: 'Ask to coach here' });
  await expect(takeBack.or(ask)).toBeVisible();
  if (await takeBack.isVisible()) { await takeBack.click(); await expect(ask).toBeVisible(); }

  await ask.click();
  await page.getByLabel(/A note for the club/u).fill('I coach juniors on weekends.');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(takeBack).toBeVisible();
  await expect(page.getByText(/They’ll let you know/u)).toBeVisible();
  await expectGoodPage(page, 'club page, asked to coach');

  const ownerContext = await browser.newContext({ baseURL, viewport });
  const owner = await ownerContext.newPage();
  expect((await owner.request.post('/api/auth/login', { data: sampleOwner })).ok()).toBe(true);
  await owner.goto('/manage/sample-club/team');
  await expect(owner.getByRole('heading', { name: 'Coach requests' })).toBeVisible();
  await expect(owner.getByText('I coach juniors on weekends.')).toBeVisible();
  await expect(owner.getByRole('button', { name: /^Accept/u }).first()).toBeVisible();
  await expectGoodPage(owner, 'team page with a coach request');
  await ownerContext.close();

  await takeBack.click();
  await expect(ask).toBeVisible();
});
