import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { currentLegalAcceptance } from './legal-acceptance';

const password = 'CourtlyShell!2026';
const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const uniqueName = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${randomUUID().slice(0, 5)}`;

async function register(page: Page, accountType: 'CLUB' | 'COACH' | 'STUDENT') {
  const username = uniqueName(accountType.toLowerCase());
  const email = `${username}@example.test`;
  const response = await page.request.post('/api/auth/register', { data: {
    accountType, name: `Shell ${accountType}`, username, email, password, ...currentLegalAcceptance,
    ...(accountType === 'CLUB' ? { businessName: 'Shell Racket Club' } : { dateOfBirth: '1990-01-01' }),
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return email;
}

const signOut = (page: Page) => page.request.post('/api/auth/logout', { data: {} });

async function inviteCoach(page: Page, email: string) {
  await register(page, 'CLUB');
  const response = await page.request.post('/api/staff/invitations', { data: { email } });
  expect(response.ok(), await response.text()).toBeTruthy();
  await signOut(page);
  return (await response.json() as { invitePath: string }).invitePath;
}

async function signIn(page: Page, email: string) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('a signed-out visitor gets a server-rendered landing page', async ({ page }) => {
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('Less time arranging.');
  expect(html).not.toContain('private demo workspace');

  await page.goto('/');
  await expect(page).toHaveTitle('Courtly: classes, bookings and people in one place');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Less time arranging.');
  for (const audience of ['For clubs and academies', 'For coaches', 'For players and parents']) {
    await expect(page.getByRole('heading', { name: audience, exact: true })).toBeVisible();
  }
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /opengraph-image/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);

  await page.getByRole('link', { name: 'Set up your club' }).click();
  await expect(page).toHaveURL(/\/signup\?as=club$/);
  await expect(page.getByRole('radio', { name: 'Club or academy' })).toBeChecked();
});

test('a signed-in club goes straight to its workspace, and a signed-out deep link asks for sign-in', async ({ page }) => {
  await page.goto('/?tab=alerts');
  await expect(page).toHaveURL(/\/login$/);

  expect((await page.request.post('/api/auth/demo', { data: {} })).ok()).toBeTruthy();
  const html = await (await page.request.get('/')).text();
  expect(html).not.toContain('Less time arranging.');
  expect(html).toContain('noindex');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Your day, in a good place/ })).toBeVisible({ timeout: 45_000 });
});

test('an unknown address shows a branded page with its own title', async ({ page }) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle('Page not found | Courtly');
  await expect(page.getByRole('heading', { name: 'We couldn’t find that page.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Courtly home' })).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations).toEqual([]);
});

test('a total outage is named instead of "something went wrong"', async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 404, json: { status: 'error', code: 404, message: 'Application not found' } }));
  await page.goto('/?tab=home');
  await expect(page.getByRole('alert').filter({ hasText: 'Courtly is temporarily unavailable' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

  await page.goto('/login');
  await signIn(page, 'someone@example.test');
  await expect(page.getByRole('alert').filter({ hasText: 'Courtly is temporarily unavailable' })).toBeVisible();
});

test('an existing coach who chooses Sign in on an invitation still joins the club', async ({ page }) => {
  const email = await register(page, 'COACH');
  await signOut(page);
  const invitePath = await inviteCoach(page, email);

  await page.goto(invitePath);
  await expect(page.getByRole('radio', { name: 'Coach', exact: true })).toBeChecked();
  await expect(page.getByRole('heading', { name: 'A club invited you to coach' })).toBeVisible();
  await page.getByRole('radio', { name: 'Club or academy' }).check();
  await expect(page.getByText('This invitation only works with a coach account.', { exact: false })).toBeVisible();

  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Faccount%3Finvite%3D/);
  await signIn(page, email);
  await expect(page.getByRole('region', { name: 'Your workspace access' }).getByRole('button', { name: /Shell Racket Club/ })).toBeVisible();
  await expect(page).toHaveURL(/\/account$/);
});

test('an invitation opened with a player account explains why it cannot be accepted', async ({ page }) => {
  const coachEmail = `${uniqueName('invited')}@example.test`;
  const invitePath = await inviteCoach(page, coachEmail);
  const playerEmail = await register(page, 'STUDENT');
  const destination = new URL(invitePath, 'http://courtly.test').searchParams.get('next')!;

  await page.goto(destination);
  const notice = page.getByRole('alert').filter({ hasText: 'This invitation needs a coach account' });
  await expect(notice).toContainText(playerEmail);
  await notice.getByRole('button', { name: 'Sign out and use another account' }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Faccount%3Finvite%3D/);
  await expect(page.getByRole('heading', { name: 'A club invited you to coach' })).toBeVisible();
});

test('the student app waits for Explore before it reads the club and rental directories', async ({ page }) => {
  await register(page, 'STUDENT');
  const requested: string[] = [];
  page.on('request', request => {
    const { hostname, pathname } = new URL(request.url());
    if (pathname === '/api/account/clubs' || pathname === '/api/rentals') requested.push(pathname);
    if (hostname === 'js.stripe.com') requested.push('stripe');
  });
  await page.goto('/manage?tab=home');
  await expect(page.getByRole('heading', { name: 'My bookings', exact: true })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(requested).toEqual([]);

  await page.getByRole('navigation', { name: 'Student navigation' }).getByRole('button', { name: 'Explore', exact: true }).click();
  await expect.poll(() => [...new Set(requested)].sort()).toEqual(['/api/account/clubs', '/api/rentals']);
});

test('tour buttons centre their labels', async ({ page }) => {
  expect((await page.request.post('/api/auth/demo', { data: {} })).ok()).toBeTruthy();
  await page.goto('/?tab=profile');
  await page.getByRole('button', { name: /tour/i }).click();
  const tour = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Close product tour' }) });
  await tour.getByRole('button', { name: 'Next', exact: true }).click();
  for (const name of ['Back', 'Next']) {
    const offset = await tour.getByRole('button', { name, exact: true }).evaluate(button => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const text = range.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return { x: Math.abs(text.x + text.width / 2 - box.x - box.width / 2), y: Math.abs(text.y + text.height / 2 - box.y - box.height / 2) };
    });
    expect(offset.x, name).toBeLessThan(1.5);
    expect(offset.y, name).toBeLessThan(1.5);
  }
});
