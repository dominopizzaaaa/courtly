import { expect, test, type Page } from '@playwright/test';
import { expectGoodPage } from './fixtures/pages';

const club = 'sample-club';
const signIn = async (page: Page, who: 'coach' | 'player') =>
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@sample.test`, password: 'courtly-sample' } })).ok()).toBe(true);
const isPhone = (page: Page) => page.viewportSize()!.width < 768;

test('a coach works from Coaching, never the club tools', async ({ page }) => {
  await signIn(page, 'coach');
  await page.goto('/clubs');
  // No button into the club tools for someone who only coaches.
  await expect(page.getByRole('link', { name: /Club tools for/u })).toHaveCount(0);
  if (isPhone(page)) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Account' }).click();
    await page.getByRole('link', { name: /^Coaching/u }).click();
  } else {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Coaching' }).click();
  }
  await expect(page).toHaveURL(/\/coaching$/u);
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your next sessions' })).toBeVisible();
  await expectGoodPage(page, 'coaching today');

  const tabs = page.getByRole('navigation', { name: 'Coaching' });
  await tabs.getByRole('link', { name: 'Calendar' }).click();
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  await tabs.getByRole('link', { name: 'My pay' }).click();
  await expect(page.getByText('Not paid yet')).toBeVisible();
  await tabs.getByRole('link', { name: 'Coach card' }).click();
  await expect(page.getByLabel('About you')).toBeVisible();
  await expectGoodPage(page, 'coaching coach card');

  // Links in emails still say /manage, and open the same screen here.
  await page.goto(`/manage/${club}/calendar?date=2031-01-06`);
  await expect(page).toHaveURL(`/coaching?club=${club}&tab=calendar&date=2031-01-06`);
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
});

test('a player without a club to coach at is told how to become a coach', async ({ page }) => {
  await signIn(page, 'player');
  await page.goto('/coaching');
  await expect(page.getByRole('heading', { name: 'Coaching' })).toBeVisible();
  await expect(page.getByText('You don’t coach at a club yet')).toBeVisible();
  await expectGoodPage(page, 'coaching, not a coach');
  if (!isPhone(page)) await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Coaching' })).toHaveCount(0);
});
