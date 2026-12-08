import { expect, test } from '@playwright/test';
import { expectGoodPage, fillSignIn, sampleOwner, samplePlayer } from './fixtures/pages';
import { CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_PRIVACY_NOTICE_VERSION, CURRENT_TERMS_VERSION } from '../src/lib/policies';

/** Clubs come in through their own pages: a front door, a sign-up in steps and a sign-in to the workspace. */
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('a new club owner signs up on the club side and lands on the setup checklist', async ({ page }) => {
  await page.goto('/for-clubs');
  await expect(page.getByRole('heading', { level: 1, name: 'Run your club on Courtly.' })).toBeVisible();
  await expectGoodPage(page, 'for clubs');
  await page.getByRole('link', { name: 'Set up your club' }).first().click();
  await expect(page.getByRole('heading', { name: 'Set up your club' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Setting up your club' }).locator('[aria-current=step]')).toContainText('You');
  await expectGoodPage(page, 'club sign-up');
  await page.getByLabel('Name').fill('Nadia Owner');
  await page.getByLabel('Email').fill(`nadia.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`);
  await page.getByLabel('Phone').fill('+65 8123 4567');
  await page.getByLabel('Password').fill('courtly-journey');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'Tell us about your club' })).toBeVisible();
  await expectGoodPage(page, 'club sign-up, your club');
  await page.getByLabel('Club name').fill(`Bishan Spin ${Date.now()}`);
  await page.getByLabel('Where do people play?').fill('5 Bishan Street 14, Singapore 579783');
  // The test API sends no email, so nothing waits for a confirmed address.
  await page.getByRole('button', { name: 'Create my club' }).click();
  await page.waitForURL('**/manage/*/settings');
});

test('a club waits in the tab while its owner confirms their email', async ({ page }) => {
  const response = await page.request.post('/api/auth/register', { data: {
    name: 'Wei Owner', email: `wei.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`, phone: '+65 8123 4567', password: 'courtly-journey', accepted: true,
    termsVersion: CURRENT_TERMS_VERSION, privacyPolicyVersion: CURRENT_PRIVACY_NOTICE_VERSION, policySetHash: CURRENT_LEGAL_POLICY_SET_HASH,
  } });
  expect(response.status(), await response.text()).toBe(201);
  // Where Courtly sends email, the API asks for a confirmed address before making a club.
  const refuse = (route: import('@playwright/test').Route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 403, json: { error: 'Please confirm your email address first.', code: 'EMAIL_VERIFICATION_REQUIRED' } }) : route.continue();
  await page.route('**/api/clubs', refuse);
  await page.goto('/for-clubs/signup');
  const name = `Clementi Loop ${Date.now()}`;
  await page.getByLabel('Club name').fill(name);
  await page.getByLabel('Where do people play?').fill('3 Clementi Road');
  await page.getByRole('button', { name: 'Create my club' }).click();
  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Setting up your club' }).locator('[aria-current=step]')).toContainText('Confirm email');
  await expectGoodPage(page, 'club sign-up, check your inbox');

  // Coming back to the tab keeps the club; one press finishes once the address is confirmed.
  await page.reload();
  await expect(page.getByText(name)).toBeVisible();
  await page.getByRole('button', { name: 'I’ve confirmed it' }).click();
  await expect(page.getByText('Not confirmed yet.')).toBeVisible();
  await page.unroute('**/api/clubs', refuse);
  await page.getByRole('button', { name: 'I’ve confirmed it' }).click();
  await page.waitForURL('**/manage/*/settings');
});

test('club sign-in opens the club, and says so when an account runs none', async ({ page }) => {
  await page.goto('/for-clubs/login');
  await expectGoodPage(page, 'club sign-in');
  await fillSignIn(page, sampleOwner);
  await page.waitForURL(url => /^\/manage(?:\/[^/]+)?$/u.test(url.pathname));

  await page.context().clearCookies();
  await page.goto('/for-clubs/login');
  await fillSignIn(page, samplePlayer);
  await expect(page.getByRole('heading', { name: 'This account doesn’t run a club yet' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Set up a club' })).toHaveAttribute('href', '/for-clubs/signup');
  await expect(page.getByRole('link', { name: 'Go to the player site' })).toHaveAttribute('href', '/');
});

test('the player sign-in pages point clubs to their own', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('link', { name: 'Club sign in' })).toHaveAttribute('href', '/for-clubs/login');
  await page.goto('/signup');
  await expect(page.getByRole('link', { name: 'Start here' })).toHaveAttribute('href', '/for-clubs/signup');
  await page.goto('/create-club');
  await page.waitForURL('**/for-clubs/signup');
});
