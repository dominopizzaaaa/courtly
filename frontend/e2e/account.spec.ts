import { expect, test } from '@playwright/test';
import { installFakeApi } from './fixtures';
import { expectGoodPage, fillSignIn } from './fixtures/pages';

test.use({ contextOptions: { reducedMotion: 'reduce' } });

test('sign up, look around the account, sign out and sign in again', async ({ page }) => {
  await installFakeApi(page); // only for "coming up" on the home page; everything else here is the real API
  const person = { email: `site.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`, password: 'a-good-password-1' };
  await page.goto('/signup?next=%2Faccount');
  await expectGoodPage(page, 'sign up');

  // Every problem is said beside its field, and the first one gets the focus.
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Name')).toBeFocused();
  for (const message of ['Type your name.', 'Type your phone number using digits.', 'Use at least 8 characters.', 'Tick the box to go on.']) await expect(page.getByText(message)).toBeVisible();
  await expectGoodPage(page, 'sign up with problems');
  await page.getByLabel('Name').fill('Sam Site');
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Phone').fill('+65 8123 4567');
  await page.getByLabel('Password').fill(person.password);
  await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/legal/terms');
  await expect(page.getByRole('link', { name: 'Privacy Notice' })).toHaveAttribute('href', '/legal/privacy');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('/account');

  await page.getByLabel('Phone').fill('+65 8765 4321');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved').first()).toBeVisible();
  const reminders = page.getByRole('checkbox', { name: /^Reminders/u });
  await expect(reminders).toBeChecked();
  await reminders.uncheck();
  await expect(page.getByText('Saved').first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Phone')).toHaveValue('+65 8765 4321');
  await expect(reminders).not.toBeChecked();
  await expect(page.getByRole('link', { name: /Run a club\? Create it/u })).toHaveAttribute('href', '/create-club');
  await expectGoodPage(page, 'account');

  await page.getByRole('link', { name: /^Security/u }).click();
  await expect(page.getByText('(this device)')).toBeVisible();
  await expectGoodPage(page, 'security');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Account' }).click();

  await page.getByRole('link', { name: 'Notifications' }).click();
  await expect(page.getByText('Nothing yet')).toBeVisible();
  await expectGoodPage(page, 'notifications');

  await page.goto('/account');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Pick a club. Pick a time. Pick your table.' })).toBeVisible();

  // A private page asks for sign-in and then comes back to itself.
  await page.goto('/notifications');
  await page.waitForURL(/\/login\?next=%2Fnotifications/u);
  await expectGoodPage(page, 'sign in');
  await fillSignIn(page, { ...person, password: 'not-the-password' });
  await expect(page.getByText('Email or password is incorrect')).toBeVisible();
  await fillSignIn(page, person);
  await page.waitForURL('/notifications');

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Hi Sam' })).toBeVisible();
  await expectGoodPage(page, 'my home');
});

test('an email address can only have one account', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Name').fill('Pat Again');
  await page.getByLabel('Email').fill('player@sample.test');
  await page.getByLabel('Phone').fill('80000000');
  await page.getByLabel('Password').fill('another-password');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('An account with this email already exists.')).toBeVisible();
});

test('every kept page is readable on its own', async ({ page }) => {
  for (const path of ['/forgot-password', '/reset-password', '/auth/mfa', '/account/verify-email', '/account/confirm-email', '/security', '/legal', '/legal/terms', '/legal/privacy', '/legal/acceptable-use', '/legal/cancellation-refunds', '/legal/package-terms', '/no-such-page']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /moment|Loading/u })).toHaveCount(0);
    await expectGoodPage(page, path);
  }
  await page.goto('/legal/child-privacy');
  await page.waitForURL(/\/legal\/privacy/u);
  await expect(page.getByRole('heading', { name: 'Children and young people' })).toBeVisible();
});

test('the site can be installed and found', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ name: 'Courtly', display: 'standalone', start_url: '/' });
  expect(await (await request.get('/sitemap.xml')).text()).toContain('/legal/terms');
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap:');
  expect((await request.get('/opengraph-image.png')).status()).toBe(200);
});
