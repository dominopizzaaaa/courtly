import { expect, test, type Page } from '@playwright/test';

/**
 * The way in on a phone: signing up and in, the club sign-up and the policies, at the
 * narrowest width and with text enlarged, plus the swipe back that used to drop a typed form.
 */
test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.skip(({ viewport }) => (viewport?.width ?? 1440) >= 768, 'Phone layouts only');

const pans = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const largeText = (page: Page) => page.addStyleTag({ content: 'html { font-size: 200% !important }' });

test('the page reaches an iPhone’s edges and still lets people zoom', async ({ page }) => {
  await page.goto('/login');
  const viewport = await page.locator('meta[name=viewport]').getAttribute('content');
  expect(viewport).toContain('viewport-fit=cover');
  expect(viewport).not.toMatch(/user-scalable=no|maximum-scale=1(?!\d)/u);
});

test('sign-up, club sign-up and the policies fit 320px with text at 200%', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ['/login', '/signup', '/for-clubs', '/for-clubs/signup', '/legal/terms', '/legal/privacy']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await largeText(page);
    expect(await pans(page), `${path} scrolls sideways`).toBeLessThanOrEqual(0);
  }
  // Three step names cannot share 320px at this size, so the screen names the one step.
  await page.goto('/for-clubs/signup');
  await largeText(page);
  await expect(page.getByText('Step 1 of 2: You').or(page.getByText('Step 1 of 3: You'))).toBeVisible();
  await expect(page.getByRole('list', { name: 'Setting up your club' }).locator('[aria-current=step]')).toContainText('You');
});

test('the steps are named under their bars at normal size', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/for-clubs/signup');
  await expect(page.getByRole('list', { name: 'Setting up your club' }).getByText('Your club')).toBeVisible();
  await expect(page.getByText(/^Step 1 of \d: You$/u)).toBeHidden();
});

test('going back from a half-typed sign-up asks first, and staying keeps it', async ({ page }) => {
  await page.goto('/for-clubs');
  await page.getByRole('link', { name: 'Set up your club' }).first().click();
  await page.getByLabel('Name').fill('Half Typed');
  await page.goBack();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Go back' }).click();
  await expect(page).toHaveURL(/\/for-clubs\/signup$/u);
  await expect(page.getByLabel('Name')).toHaveValue('Half Typed');
});

test('the sign-in links under the form are a finger wide', async ({ page }) => {
  await page.goto('/login');
  for (const name of ['Forgot your password?', 'Create an account', 'Club sign in']) {
    const box = await page.getByRole('link', { name }).boundingBox();
    expect(box?.height, name).toBeGreaterThanOrEqual(44);
  }
});

test('the account menu closes with Escape even when the press left no focus on it, as in Safari', async ({ page }) => {
  expect((await page.request.post('/api/auth/login', { data: { email: 'owner@sample.test', password: 'courtly-sample' } })).ok()).toBe(true);
  await page.goto('/c/sample-club');
  const menu = page.getByRole('button', { name: /^Your account/u });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeFocused();
});
