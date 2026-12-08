import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { Me, NotificationItem } from '../src/lib/contract';
import { installFakeApi } from './fixtures';
import { sampleBooking } from './fixtures/club';
import { expectGoodPage, fillSignIn, sampleOwner, signIn } from './fixtures/pages';

test.use({ contextOptions: { reducedMotion: 'reduce' } });

test('a booking notification shows the club and opens the booking address', async ({ page }) => {
  const booking = sampleBooking();
  const me: Me = {
    user: { id: 'notice-player', name: 'Pat Player', email: 'player@sample.test', phone: '', emailVerified: true },
    clubs: [], unreadNotifications: 0,
  };
  const time = 'Fri 11 Dec, 7:30 pm to 8:30 pm';
  const notice: NotificationItem = {
    id: 'booking-notice', type: 'BOOKING_CONFIRMED', title: 'Booked: Normal Table 3',
    body: `${time} at ${booking.club.name}, ${booking.outlet.name}. ${booking.outlet.address}.`,
    href: `/bookings/${booking.placeId}`, clubName: booking.club.name,
    createdAt: '2026-12-08T00:00:00.000Z', readAt: '2026-12-08T00:01:00.000Z',
  };
  await page.route('**/api/auth/me', route => route.fulfill({ json: me }));
  await page.route('**/api/me/notifications', route => route.fulfill({ json: { items: [notice], nextCursor: null } }));
  await page.route(`**/api/me/bookings/${booking.placeId}`, route => route.fulfill({ json: booking }));

  await page.goto('/notifications');
  const row = page.getByRole('link', { name: /^Booked: Normal Table 3/u });
  await expect(row.getByText(booking.club.name, { exact: true })).toBeVisible();
  await expect(row.getByText(time, { exact: true })).toBeVisible();
  await expect(page.getByText(booking.outlet.address)).toHaveCount(0);

  await row.click();
  await expect(page).toHaveURL(notice.href);
  await expect(page.getByText(booking.outlet.address, { exact: true })).toBeVisible();
});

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
  await expect(page.getByRole('link', { name: /Run a club\? Create it/u })).toHaveAttribute('href', '/for-clubs/signup');
  await expectGoodPage(page, 'account');

  await page.getByRole('link', { name: /^Security/u }).click();
  await expect(page.getByText('(this device)')).toBeVisible();
  await expectGoodPage(page, 'security');
  const accountMenu = page.getByRole('button', { name: /^Your account:/u });
  if (await accountMenu.isVisible()) { await accountMenu.click(); await page.getByRole('link', { name: 'Account settings' }).click(); }
  else await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Account' }).click();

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

/** What an authenticator app shows for this key right now. */
function authenticatorCode(secret: string) {
  const bits = [...secret.replace(/[^A-Z2-7]/gu, '')].map(letter => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5, '0')).join('');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac('sha1', Buffer.from((bits.match(/.{8}/gu) ?? []).map(byte => parseInt(byte, 2)))).update(counter).digest();
  return String((hash.readUInt32BE(hash.at(-1)! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('two-step sign-in can be turned on and then guards the account', async ({ page }) => {
  const person = { email: `site.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`, password: 'a-good-password-2' };
  await page.goto('/signup?next=%2Faccount%2Fsecurity');
  for (const [label, value] of [['Name', 'Tess Two'], ['Email', person.email], ['Phone', '81234567'], ['Password', person.password]]) await page.getByLabel(label!).fill(value!);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Set it up' }).click();
  const secret = (await page.locator('code').textContent())!;
  // The same key three ways. None of them may leave the page in a request.
  const asked: string[] = [];
  page.on('request', request => asked.push(request.url()));
  const picture = page.getByRole('img', { name: /^QR code/u });
  await expect(picture).toBeVisible();
  expect((await picture.boundingBox())!.width).toBeGreaterThan(180);
  const address = new URL((await page.getByRole('link', { name: 'open the app on this device' }).getAttribute('href'))!);
  expect([address.protocol, address.searchParams.get('secret'), address.searchParams.get('issuer'), decodeURIComponent(address.pathname.split('/').at(-1)!)])
    .toEqual(['otpauth:', secret, 'Courtly', `Courtly:${person.email}`]);
  await expectGoodPage(page, 'two-step setup');
  expect(asked.filter(url => url.includes(secret))).toEqual([]);
  await page.getByLabel('6-digit code').fill(authenticatorCode(secret));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByText('Save these recovery codes now')).toBeVisible();
  const recovery = (await page.locator('ul.font-mono li').first().textContent())!;
  await expectGoodPage(page, 'recovery codes');

  await page.goto('/account');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL('/');
  await page.goto('/login?next=%2Fnotifications');
  await fillSignIn(page, person);
  await page.waitForURL('/auth/mfa');
  await expectGoodPage(page, 'second step');
  await page.getByText('Recovery code', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Recovery code' }).fill(recovery);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('/notifications');
  await expect(page.getByText('Nothing yet')).toBeVisible();
});

test('the first Tab in club tools can skip the menu', async ({ page }) => {
  await signIn(page, '/manage/sample-club/top-ups', sampleOwner);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();

  // On a phone an open menu covers the page, so skipping has to close it.
  const menu = page.getByRole('button', { name: 'More' });
  if (!await menu.isVisible()) return;
  await menu.click();
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('main')).toBeFocused();
});

const newPerson = (password: string) => ({ email: `site.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`, password });
async function signUp(page: Page, person: { email: string; password: string }, next: string) {
  await page.goto(`/signup?${new URLSearchParams({ next })}`);
  for (const [label, value] of [['Name', 'Ann Away'], ['Email', person.email], ['Phone', '81234567'], ['Password', person.password]]) await page.getByLabel(label!).fill(value!);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL(next);
}

async function seedGuest(page: Page) {
  await page.evaluate(() => sessionStorage.setItem('courtly:booking-guest', JSON.stringify({
    owner: 'synthetic-person:club:TABLE', forOther: true, name: 'A child', age: '10',
  })));
}
async function expectGuest(page: Page, present: boolean) {
  expect(await page.evaluate(() => sessionStorage.getItem('courtly:booking-guest') !== null)).toBe(present);
}

for (const invalidation of ['server revocation', 'cookie clearing'] as const) test(`a session that ends on an open page asks to sign in there and goes on (${invalidation})`, async ({ page, context, request }) => {
  const person = newPerson('a-good-password-3');
  await signUp(page, person, '/account');
  const ask = page.getByRole('dialog', { name: 'Sign in again to go on' });
  const phone = page.getByLabel('Phone');
  const expire = async () => {
    if (invalidation === 'cookie clearing') { await context.clearCookies(); return; }
    // Revoke the server row through an independent HTTP cookie jar, leaving
    // this browser's cookie and storage intact. The idle-expiry integration
    // test covers the same SIGNED_OUT response with an actual elapsed clock.
    const cookie = (await context.cookies()).map(({ name, value }) => `${name}=${value}`).join('; ');
    expect((await request.post('/api/auth/logout', { headers: { Cookie: cookie } })).ok()).toBe(true);
  };
  await seedGuest(page);

  await phone.fill('+65 8000 1111');
  await expire();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(ask.getByLabel('Email')).toHaveValue(person.email);
  await expect(ask.getByLabel('Password')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ask).toBeVisible();
  await expectGoodPage(page, 'sign in again');
  await ask.getByLabel('Password').fill('not-the-password');
  await ask.getByRole('button', { name: 'Sign in' }).click();
  await expect(ask.getByText('Email or password is incorrect')).toBeVisible();
  await ask.getByLabel('Password').fill(person.password);
  await ask.getByRole('button', { name: 'Sign in' }).click();
  await expect(ask).toBeHidden();
  await expect(page.getByText('Saved').first()).toBeVisible();
  await expectGuest(page, true);
  await page.reload();
  await expect(phone).toHaveValue('+65 8000 1111');

  // Somebody else signing in there never sends what the first person typed.
  await phone.fill('+65 8000 2222');
  await expire();
  await page.getByRole('button', { name: 'Save' }).click();
  const sent: string[] = [];
  page.on('request', request => { if (request.method() === 'PATCH') sent.push(request.url()); });
  await ask.getByLabel('Email').fill('player@sample.test');
  await ask.getByLabel('Password').fill('courtly-sample');
  await ask.getByRole('button', { name: 'Sign in' }).click();
  // The account menu holds the address too, out of sight until opened.
  await expect(page.getByText('player@sample.test').filter({ visible: true }).first()).toBeVisible();
  await expect(phone).not.toHaveValue('+65 8000 2222');
  expect(sent).toEqual([]);
  await expectGuest(page, false);

  // Signing out is noticed in every open tab.
  const other = await context.newPage();
  await other.goto('/notifications');
  await expect(other.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await seedGuest(other);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await other.waitForURL(/\/login\?next=%2Fnotifications/u);
  await expectGuest(other, false);
  await other.close();
});

test('a tab that is still opening notices a sign-out elsewhere', async ({ page, context }) => {
  await signUp(page, newPerson('a-good-password-4'), '/account');
  const other = await context.newPage();
  let signedOut = () => {};
  const afterSignOut = new Promise<void>(resolve => { signedOut = resolve; });
  let answered = () => {};
  const beforeSignOut = new Promise<void>(resolve => { answered = resolve; });
  // The first answer is from before the sign-out and arrives after it.
  await other.route('**/api/auth/me', async route => {
    const response = await route.fetch();
    answered();
    await afterSignOut;
    await route.fulfill({ response });
  }, { times: 1 });
  await other.goto('/notifications');
  await beforeSignOut;
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(url => url.pathname === '/');
  signedOut();
  await other.waitForURL(/\/login\?next=%2Fnotifications/u);
  await other.close();
});

test('an explicit sign-out reaches a tab waiting for reauthentication and forgets its guest', async ({ page, context, request }) => {
  await signUp(page, newPerson('a-good-password-6'), '/account');
  const other = await context.newPage();
  try {
    await other.goto('/account');
    await expect(other.getByLabel('Phone')).toHaveValue('81234567');
    await seedGuest(other);
    const cookie = (await context.cookies()).map(({ name, value }) => `${name}=${value}`).join('; ');
    expect((await request.post('/api/auth/logout', { headers: { Cookie: cookie } })).ok()).toBe(true);
    await other.getByLabel('Phone').fill('+65 8000 3333');
    await other.getByRole('button', { name: 'Save' }).click();
    await expect(other.getByRole('dialog', { name: 'Sign in again to go on' })).toBeVisible();
    await expectGuest(other, true);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await other.waitForURL(/\/login\?next=%2Faccount/u);
    await expectGuest(other, false);
    await expect(other.getByRole('dialog')).toHaveCount(0);
  } finally { await other.close(); }
});

test('an outage is not a sign-out', async ({ page }) => {
  await signUp(page, newPerson('a-good-password-4'), '/notifications');
  await page.route('**/api/auth/me', route => route.abort());
  await page.goto('/notifications');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/notifications');
  await page.goto('/clubs');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/notifications');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.unroute('**/api/auth/me');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('Nothing yet')).toBeVisible();
});

test('resetting a password leads back to what was chosen', async ({ page, context }) => {
  const chosen = '/c/sample-club/confirm?kind=TABLE&date=2030-01-02';
  await page.goto(`/login?${new URLSearchParams({ next: chosen })}`);
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await page.getByLabel('Email').fill(newPerson('').email);
  await page.getByRole('button', { name: 'Send link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', `/login?${new URLSearchParams({ next: chosen })}`);

  // The emailed link opens in a tab of its own, and its secret leaves the address bar.
  const emailed = await context.newPage();
  await emailed.route('**/api/auth/password-reset/confirm', route => route.fulfill({ json: { ok: true } }));
  await emailed.goto('/account/reset-password#token=only-an-example-of-a-long-reset-token');
  await expect(emailed).toHaveURL(/\/account\/reset-password$/u);
  await emailed.getByLabel('New password').fill('a-new-password-1');
  await emailed.getByLabel('Type it again').fill('a-new-password-1');
  await emailed.getByRole('button', { name: 'Save password' }).click();
  await expect(emailed.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', `/login?${new URLSearchParams({ next: chosen })}`);
  await emailed.close();
});

test('closing a question puts the focus back on what asked it', async ({ page }) => {
  await signUp(page, newPerson('a-good-password-5'), '/account/security');
  const button = page.getByRole('button', { name: /^Sign out / });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Sign out on this device?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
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
  for (const path of ['/forgot-password', '/reset-password', '/auth/mfa', '/account/verify-email', '/account/confirm-email', '/security', '/legal', '/legal/terms', '/legal/privacy', '/legal/acceptable-use', '/legal/cancellation-refunds', '/legal/top-up-terms', '/no-such-page']) {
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

test('an emailed confirmation link opened while signed out asks to sign in, then confirms', async ({ page }) => {
  // The link proves the mailbox; the account's own session proves the rest.
  let confirmedWith: string | null = null;
  await page.route('**/api/auth/verify-email', async route => {
    const signedIn = Boolean((await route.request().allHeaders()).cookie?.includes('courtly_session'));
    if (!signedIn) return route.fulfill({ status: 401, json: { error: 'Please sign in to continue', code: 'SIGNED_OUT' } });
    confirmedWith = (route.request().postDataJSON() as { token: string }).token;
    return route.fulfill({ json: { ok: true, verifiedAt: new Date().toISOString() } });
  });
  await page.goto('/account/verify-email#token=only-an-example-of-a-long-verification-token');
  await expect(page).toHaveURL(/\/account\/verify-email$/u);
  await expect(page.getByRole('heading', { name: 'Sign in to confirm your email' })).toBeVisible();
  await expectGoodPage(page, 'confirm email signed out');
  await page.getByRole('link', { name: 'Sign in' }).click();
  await fillSignIn(page);
  await page.waitForURL('/account/verify-email');
  await expect(page.getByRole('heading', { name: 'Your email is confirmed' })).toBeVisible();
  expect(confirmedWith).toBe('only-an-example-of-a-long-verification-token');
});
