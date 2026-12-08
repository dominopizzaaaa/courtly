import type { Server } from 'node:http';
import { expect, test, type Page } from '@playwright/test';
import { CLUB_SLUG } from './fixtures/club';
import { hourlyClubSlug, type FakeApi } from './fixtures/fake-api';
import { ensureClassDates, installFakeApi, serveRenderedPages, usesFixtures } from './fixtures';
import { clubDay, expectGoodPage, fillSignIn, signIn } from './fixtures/pages';

const home = `/c/${CLUB_SLUG}`;
// Colours are judged once they have settled, not halfway through a fade.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

let server: Server | null = null;
let fake: FakeApi | null = null;
test.beforeAll(async ({ baseURL }) => { server = await serveRenderedPages(); await ensureClassDates(baseURL!); });
test.afterAll(() => { server?.closeAllConnections(); server?.close(); });
test.beforeEach(async ({ page }) => { fake = await installFakeApi(page); });

/** A day far enough ahead that cancelling is still free. */
const day = clubDay(6);
const times = (page: Page) => page.getByRole('group', { name: 'Start time' }).getByRole('radio', { disabled: false });
const isPhone = (page: Page) => page.viewportSize()!.width < 768;
const summary = (page: Page) => page.locator('dl').first();

test('anyone can read a club’s pages, and search engines get the facts', async ({ page }) => {
  expect((await page.goto(home))!.status()).toBe(200);
  const html = await (await page.request.get(home)).text();
  expect(html).toContain('<script type="application/ld+json">');
  expect(html).toContain('SportsActivityLocation');
  await expect(page).toHaveTitle(/Bukit Merah Table Tennis/u);
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', new RegExp(`${home}$`, 'u'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Get directions' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'WhatsApp' }).first()).toHaveAttribute('href', 'https://wa.me/6580000000');
  await expectGoodPage(page, 'club home');
  for (const [link, heading] of [[/Pricing/u, 'Prices'], [/^(Book a table|Tables)$/u, 'Book a table'], [/^Classes$/u, 'Classes'], [/1-1/u, '1-1 coaching']] as const) {
    await page.getByRole('navigation', { name: 'Bukit Merah Table Tennis' }).getByRole('link', { name: link }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByRole('status')).toHaveCount(0);
    await expectGoodPage(page, `club ${heading}`);
  }
  await page.goto(`${home}/pricing`);
  await expect(page.getByRole('heading', { name: 'Buy credits' })).toBeVisible();
  const tableTopUp = page.getByRole('listitem').filter({ hasText: '144 credits for S$120' });
  await expect(tableTopUp).toContainText('144 credits for S$120');
  await expect(tableTopUp).toContainText('For any booking at this club');
  await expect(tableTopUp).not.toContainText('10 + 2 hours');
  expect((await page.goto('/c/no-such-club'))!.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'We couldn’t find that club' })).toBeVisible();
});

test('a visitor finds a club by name', async ({ page }) => {
  await page.goto('/');
  await expectGoodPage(page, 'home');
  await page.getByRole('searchbox').fill('merah');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.waitForURL(/\/clubs\?search=merah/u);
  await expect(page.locator(`a[href="${home}"]`)).toContainText('Bukit Merah Table Tennis');
  await expectGoodPage(page, 'clubs');
  await page.getByRole('searchbox').fill('zzzz');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('No club matches “zzzz”')).toBeVisible();
});

test('table: choose signed out, sign in without losing it, book for a child, then cancel', async ({ page }) => {
  await page.goto(`${home}/tables?date=${day}`);
  await page.getByText('1.5 hours', { exact: true }).click();
  await times(page).first().waitFor();
  await page.getByText('10:00 am', { exact: true }).click();

  // The map and the list are two ways to the same choice, both shown on every screen.
  const pick = page.getByRole('group', { name: 'Table', exact: true });
  await expect(pick.getByRole('radio', { name: /Any free table/u })).toBeChecked();
  const onMap = page.getByRole('button', { name: /^Normal Table 3,/u });
  const inList = pick.getByRole('radio', { name: /^Normal Table 3\b/u });
  await onMap.focus(); await page.keyboard.press('Enter');
  await expect(onMap).toHaveAttribute('aria-pressed', 'true');
  await expect(inList).toBeChecked();
  await pick.getByRole('radio', { name: /^Normal Table 4\b/u }).check({ force: true });
  if (isPhone(page)) {
    await page.reload();
    await expect(pick.getByRole('radio', { name: /^Normal Table 4\b/u })).toBeChecked(); // the choice is kept
  }
  await expect(page.getByRole('button', { name: /^Normal Table 4,/u })).toHaveAttribute('aria-pressed', 'true');
  await expectGoodPage(page, 'choose a table');

  await page.getByRole('link', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Normal Table 4' })).toBeVisible();
  await expect(summary(page)).toContainText('10:00 am – 11:30 am');
  await expect(summary(page)).toContainText('$18');
  await expectGoodPage(page, 'confirm signed out');
  await page.getByRole('main').getByRole('link', { name: 'Sign in' }).click();
  await fillSignIn(page);

  await expect(page.getByRole('heading', { level: 1, name: 'Normal Table 4' })).toBeVisible();
  const balance = page.getByRole('radio', { name: /^Use \d+ credits/u });
  await expect(balance).toBeChecked();
  if (usesFixtures) await expect(page.getByText('232 credits available. 214 credits left after booking.')).toBeVisible();
  await page.getByText(/^Someone else/u).click();
  await page.getByRole('button', { name: /^Book with credits$/u }).click();
  await expect(page.getByText('Type their name.')).toBeVisible();
  await page.getByLabel('Their name').fill('Ann Tan');
  await page.getByLabel('Their age').fill('9');
  expect(page.url()).not.toContain('Ann');
  await expect(page.getByText(/^Free to cancel until/u)).toBeVisible();
  await expectGoodPage(page, 'confirm signed in');
  await page.getByRole('button', { name: 'Book with credits' }).click();

  await expect(page.getByText('You’re booked')).toBeVisible();
  await expect(page.getByText('Ann Tan')).toBeVisible();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  expect((await file).suggestedFilename()).toBe('courtly-booking.ics');
  await expectGoodPage(page, 'booked');

  await page.goto('/bookings');
  await expectGoodPage(page, 'my bookings');
  await page.getByRole('link', { name: /Normal Table 4/u }).first().click();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByRole('dialog')).toContainText('You get 18 credits back at Bukit Merah Table Tennis.');
  await expectGoodPage(page, 'cancel dialog');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await page.goto('/bookings?when=past');
  await expect(page.getByRole('link', { name: /Normal Table 4.*Cancelled/u }).first()).toBeVisible();
});

test('table: move it, and see the price difference first', async ({ page }) => {
  await signIn(page, `${home}/tables?date=${day}`);
  await page.getByText('11:00 am', { exact: true }).click();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.getByRole('button', { name: /^Book with credits$/u }).click();
  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Move booking' })).toBeVisible();
  // Another time keeps the table it has.
  await page.getByText('2:30 pm', { exact: true }).click();
  await expect(page.getByRole('radio', { name: /^Keep Normal Table 1\b/u })).toBeChecked();
  await expect(page.getByRole('heading', { name: /^New time: .*, 2:30 pm, Normal Table 1$/u })).toBeVisible();
  await expect(page.getByText(/^Your table changes/u)).toHaveCount(0);
  await page.getByText(/^Premium (?:from )?S\$/u).first().click();
  await page.getByText('3:00 pm', { exact: true }).click();
  await expect(page.getByText(/^Your table changes from Normal Table 1 to Premium Table \d+\.$/u)).toBeVisible();
  await expect(page.getByText('This costs 2 credits more, taken from your credits.')).toBeVisible();
  await expectGoodPage(page, 'move a table');
  await page.getByRole('button', { name: 'Move booking' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Premium Table/u })).toBeVisible();
  await expect(page.locator('dl')).toContainText('3:00 pm – 4:00 pm');
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('table: going back from payment says it is yours, not that someone took it', async ({ page }) => {
  test.skip(!usesFixtures && !process.env.E2E_CARDS, 'needs a club that takes cards');
  await signIn(page, `${home}/tables?date=${day}`);
  await page.getByText('4:00 pm', { exact: true }).click();
  await page.getByRole('button', { name: 'Choose a table' }).click();
  await page.getByRole('button', { name: /^Normal Table 2,/u }).click();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.getByRole('radio', { name: /^Pay S\$\d+ for this booking/u }).check();
  await page.getByRole('button', { name: /^Go to payment/u }).click();
  await page.waitForURL(/\/orders\//u);
  await page.goBack();
  await expect(page.getByText('You already have this')).toBeVisible();
  await page.getByRole('link', { name: 'See your booking' }).click();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('table: a lost answer, then a reload, does not book and charge twice', async ({ page }) => {
  await signIn(page, `${home}/tables?date=${day}`);
  await page.getByText('5:00 pm', { exact: true }).click();
  await page.getByRole('link', { name: 'Continue' }).click();
  const book = page.getByRole('button', { name: /^Book with credits$/u });
  await expect(book).toBeVisible();
  if (fake) fake.nextBooking = 'lost';
  else await page.route('**/api/clubs/*/bookings', async route => { await route.fetch(); await route.abort(); }, { times: 1 });
  await book.click();
  // Next to the button, where someone on a phone is looking.
  const unsure = page.getByText(/we don’t know if that went through/u);
  await expect(unsure).toBeInViewport();
  await expect(unsure.getByRole('link', { name: 'My bookings' })).toHaveAttribute('href', '/bookings');
  await page.reload();
  await expect(page.getByText('You already have a booking at this time')).toBeVisible();
  await expect(book).toHaveCount(0);
  await expectGoodPage(page, 'already booked then');
  // Two tables for friends are fine, on purpose.
  await page.getByRole('button', { name: 'Book another table too' }).click();
  await expect(book).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'See that booking' }).click();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('12 credits came back to your balance.')).toBeInViewport();
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('a child’s name is still there after leaving to buy credits, and gone after signing out', async ({ page }) => {
  await signIn(page, `${home}/classes`);
  await page.getByRole('link', { name: /^Book Beginner class/u }).last().click();
  await page.getByText(/^Someone else/u).click();
  await page.getByLabel('Their name').fill('Little One');
  await expect(page.getByLabel('Their age')).toHaveCount(0); // a class only asks for a name
  const here = page.url();
  expect(here).not.toContain('Little');
  await page.goto('/wallet');
  await page.goto(here);
  await expect(page.getByLabel(/^Someone else/u)).toBeChecked();
  await expect(page.getByLabel('Their name')).toHaveValue('Little One');
  await page.goto('/account');
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await page.waitForURL(url => url.pathname === '/');
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('Little');
});

test('a page opens at its top, and Back returns to where someone was', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 727 });
  const scrolled = () => page.evaluate(() => Math.round(window.scrollY));
  await page.goto(home);
  await page.getByRole('link', { name: 'See dates' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Classes' })).toBeVisible();
  const link = page.getByRole('link', { name: /^Book Beginner class/u }).last();
  await link.click();
  // On the first screen of a phone: what it is, and what to do next.
  await expect(page.getByRole('heading', { level: 1, name: 'Beginner class' })).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Sign in to book' })).toBeInViewport();
  expect(await scrolled()).toBe(0);
  await page.goBack();
  await expect(link).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: 'See dates' })).toBeInViewport();
  expect(await scrolled()).toBeGreaterThan(100);
});

test('a club without online payment says how to pay before asking for an account', async ({ page }) => {
  test.skip(usesFixtures || Boolean(process.env.E2E_CARDS), 'the seeded club takes no cards');
  const how = page.getByText(/doesn’t take payment online$/u);
  await page.goto(`${home}/tables?date=${day}`);
  await expect(how).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'WhatsApp' })).toBeVisible();
  await page.getByText('9:00 am', { exact: true }).click();
  await page.getByRole('link', { name: 'Continue' }).click();
  await expect(how).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create an account' })).toBeVisible();
  await signIn(page, `${home}/tables?date=${day}`); // who has credits
  await expect(times(page).first()).toBeEnabled();
  await expect(how).toHaveCount(0);
});

test('class: book a date from the timetable', async ({ page }) => {
  await signIn(page, `${home}/classes`);
  await page.getByRole('link', { name: /^Book Beginner class/u }).last().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Beginner class' })).toBeVisible();
  await expect(summary(page)).toContainText('With Chen Coach');
  await expectGoodPage(page, 'confirm a class');
  await page.getByRole('button', { name: 'Book with credits' }).click();
  await expect(page.getByText('You’re booked')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Move', exact: true })).toHaveCount(0);
  await page.goto(`${home}/classes`);
  await expect(page.getByText('You’re booked').first()).toBeVisible();
  // A parent who plays too can still add their child.
  await page.getByRole('link', { name: /^Add someone to Beginner class/u }).first().click();
  await expect(page.getByText('You have a place in this class yourself.')).toBeVisible();
  await expect(page.getByLabel('Their name')).toBeVisible();
  await expectGoodPage(page, 'add someone to a class');
  await page.goto('/bookings');
  await page.getByRole('link', { name: /Beginner class/u }).first().click();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('table: make it half an hour longer, and pay the difference in credits', async ({ page }) => {
  await signIn(page, `${home}/tables?date=${day}`);
  await page.getByText('9:00 am', { exact: true }).click();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.getByRole('button', { name: /^Book with credits$/u }).click();
  await expect(page.getByText('You’re booked')).toBeVisible();
  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Move booking' })).toBeVisible();
  await expect(page.getByText(/^Now: .*9:00 am, 1 hour, Normal Table 1\. Pick another time, or make it longer or shorter\.$/u)).toBeVisible();
  // The length it has now is chosen, and the choice is kept in the address.
  await expect(page.getByRole('radio', { name: '1 hour', exact: true })).toBeChecked();
  await page.getByText('1.5 hours', { exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('minutes')).toBe('90');
  await page.getByText('9:00 am', { exact: true }).click();
  await expect(page.getByRole('radio', { name: /^Keep Normal Table 1\b/u })).toBeChecked();
  await expect(page.getByRole('heading', { name: /^New time: .*, 9:00 am, for 1\.5 hours, Normal Table 1$/u })).toBeVisible();
  await expect(page.getByText('This costs 6 credits more, taken from your credits.')).toBeVisible();
  await expectGoodPage(page, 'make a table longer');
  await page.getByRole('button', { name: 'Move booking' }).click();
  await page.waitForURL(/\/bookings\/[^/]+$/u);
  await expect(page.locator('dl')).toContainText('9:00 am – 10:30 am');
  await expect(page.locator('dl')).toContainText('18 credits');
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByRole('dialog')).toContainText('You get 18 credits back');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('1-1: book a time the coach agreed, then move it the same way', async ({ page }) => {
  await signIn(page, `${home}/coaching?date=${day}`);
  const coach = page.getByRole('radio', { name: /Chen Coach/u });
  if (!await coach.isChecked()) await page.getByText('Head coach', { exact: true }).click();
  await times(page).first().waitFor();
  await page.getByText('10:00 am', { exact: true }).click();
  await expectGoodPage(page, 'choose a 1-1');
  await page.getByRole('link', { name: 'Continue' }).click();
  // Booked at once, after the player says the coach agrees.
  const book = page.getByRole('button', { name: 'Book with credits' });
  await expect(book).toBeDisabled();
  await expect(page.getByText(/has to say yes/u)).toHaveCount(0);
  await page.getByLabel('I have checked with my coach and they agree to this booking').check();
  await expectGoodPage(page, 'confirm a 1-1');
  await book.click();
  await expect(page.getByText('You’re booked')).toBeVisible();
  await expect(page.getByText('Waiting for the coach')).toHaveCount(0);
  await expectGoodPage(page, '1-1 booked');

  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Move booking' })).toBeVisible();
  // An old fixed-length session keeps its length.
  await expect(page.getByRole('group', { name: 'How long' })).toHaveCount(0);
  await page.getByText('3:00 pm', { exact: true }).click();
  await expect(page.getByText('The price is the same.')).toBeVisible();
  const move = page.getByRole('button', { name: 'Move booking' });
  await expect(move).toBeDisabled();
  await page.getByLabel('I have checked with my coach and they agree to this change').check();
  await expectGoodPage(page, 'move a 1-1');
  await move.click();
  await page.waitForURL(/\/bookings\/[^/]+$/u);
  await expect(page.locator('dl')).toContainText('3:00 pm – 4:00 pm');
  await expect(page.getByText('Move requested')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByRole('dialog')).toContainText('You get 80 credits back');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('hourly 1-1: move it and make it longer, paying the difference', async ({ page }) => {
  test.skip(!usesFixtures, 'needs a coach with an hourly price');
  await signIn(page, `/c/${hourlyClubSlug}/confirm?${new URLSearchParams({ kind: 'coaching', date: day, minutes: '60', coach: 'coach-chen', outlet: 'outlet-bm', start: `${day}T02:00:00.000Z` })}`);
  await page.getByLabel('I have checked with my coach and they agree to this booking').check();
  await page.getByRole('radio', { name: /^Use 100 credits/u }).check();
  await page.getByRole('button', { name: 'Book with credits' }).click();
  await expect(page.getByText('You’re booked')).toBeVisible();

  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await expect(page.getByLabel('Session length')).toHaveValue('60');
  await page.getByLabel('Session length').selectOption({ label: '1.5 hours' });
  await page.getByText('11:00 am', { exact: true }).click();
  await expect(page.getByRole('heading', { name: /^New time: .*, 11:00 am, for 1\.5 hours, Chen Coach$/u })).toBeVisible();
  await expect(page.getByText('This costs 50 credits more, taken from your credits.')).toBeVisible();
  await page.getByLabel('I have checked with my coach and they agree to this change').check();
  await expectGoodPage(page, 'make a 1-1 longer');
  await page.getByRole('button', { name: 'Move booking' }).click();
  await page.waitForURL(/\/bookings\/[^/]+$/u);
  await expect(page.locator('dl')).toContainText('11:00 am – 12:30 pm');
  await expect(page.locator('dl')).toContainText('150 credits');
});

test('1-1: buy a coaching bundle, use a session, then get it back', async ({ page }) => {
  test.skip(!usesFixtures, 'needs a club that sells a coaching bundle');
  fake!.offersCoachingBundle = true;
  await signIn(page, `${home}/confirm?${new URLSearchParams({ kind: 'coaching', date: day, session: 'coaching-1', coach: 'coach-chen', outlet: 'outlet-bm', start: `${day}T02:00:00.000Z` })}`);

  await expect(page.getByRole('region', { name: 'Coaching bundle' })).toContainText('3 sessions for 210 credits, saving 30 credits.');
  await page.getByRole('button', { name: 'Buy bundle' }).click();
  const purchase = page.getByRole('dialog');
  await expect(purchase).toContainText('You’ll spend 210 credits');
  await purchase.getByRole('button', { name: 'Buy for 210 credits' }).click();

  await expect(page.getByRole('radio', { name: /^Use 1 session from your Tier 1 bundle/u })).toBeChecked();
  await page.getByLabel('I have checked with my coach and they agree to this booking').check();
  await page.getByRole('button', { name: 'Book with bundle' }).click();
  await expect(page.getByText('1 session from your coaching bundle', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByRole('dialog')).toContainText('One session goes back to your coaching bundle.');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText(/One session came back to your bundle/u)).toBeVisible();

  await page.goto('/wallet');
  await expect(page.getByText('Tier 1 · 3 sessions left')).toBeVisible();
  await expect(page.getByText('22 credits', { exact: true })).toBeVisible();
});

test('buy prepaid hours from a club without choosing a lesson time', async ({ page }) => {
  test.skip(!usesFixtures, 'needs a club that sells prepaid hours');
  fake!.balance = 45_000;
  const path = `/c/${hourlyClubSlug}`;
  await page.goto(path);
  await page.getByRole('link', { name: 'Prepaid 1-1 hours' }).click();
  const offers = page.getByRole('region', { name: 'Prepaid 1-1 hours' });
  await expect(offers.getByRole('region', { name: 'Tier 1' })).toContainText('3 hours for 210 credits, saving 90 credits.');
  await expect(offers.getByRole('link', { name: 'Sign in to buy prepaid hours' })).toBeVisible();
  await offers.getByRole('link', { name: 'Sign in to buy prepaid hours' }).click();
  await fillSignIn(page);
  await page.waitForURL(url => url.pathname === `${path}/coaching`);
  await expectGoodPage(page, 'prepaid coaching offers');

  for (const balance of [240, 30]) {
    await offers.getByRole('button', { name: 'Buy prepaid hours for Tier 1' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Buy for 210 credits' }).click();
    await expect(offers.getByText(`Your balance here: ${balance} credits`)).toBeVisible();
  }
  expect(fake!.bundleRemaining).toBe(360);
  expect(fake!.bookings).toHaveLength(0);
  await expect(offers.getByText('You need 180 credits more to buy this bundle.')).toBeVisible();
  await offers.getByRole('link', { name: 'View your wallet' }).click();
  await expect(page.getByText('Tier 1 · 6 hours left')).toBeVisible();
});

test('hourly 1-1: buy prepaid hours, use 90 minutes, then get them back', async ({ page }) => {
  test.skip(!usesFixtures, 'needs a club that sells prepaid hours');
  await signIn(page, `/c/${hourlyClubSlug}/confirm?${new URLSearchParams({ kind: 'coaching', date: day, minutes: '90', coach: 'coach-chen', outlet: 'outlet-bm', start: `${day}T02:00:00.000Z` })}`);

  // 3 hours at S$100 an hour cost 300 credits one by one.
  await expect(page.getByRole('region', { name: 'Coaching bundle' })).toContainText('for 210 credits, saving 90 credits.');
  await page.getByRole('button', { name: 'Buy bundle' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Buy for 210 credits' }).click();

  await expect(page.getByRole('radio', { name: /^Use .+ from your Tier 1 bundle/u })).toBeChecked();
  await page.getByLabel('I have checked with my coach and they agree to this booking').check();
  await page.getByRole('button', { name: 'Book with bundle' }).click();
  await expect(page.getByText(/from your coaching bundle$/u)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByRole('dialog')).toContainText('back in your coaching bundle.');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText(/came back to your bundle/u)).toBeVisible();

  await page.goto('/wallet');
  await expect(page.getByText(/^Tier 1 · .+ left$/u)).toBeVisible();
});

test('hourly 1-1 paid with prepaid hours: make it longer or shorter, and the hours pay the difference', async ({ page }) => {
  test.skip(!usesFixtures, 'needs a club that sells prepaid hours');
  await signIn(page, `/c/${hourlyClubSlug}/confirm?${new URLSearchParams({ kind: 'coaching', date: day, minutes: '60', coach: 'coach-chen', outlet: 'outlet-bm', start: `${day}T02:00:00.000Z` })}`);
  await page.getByRole('button', { name: 'Buy bundle' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Buy for 210 credits' }).click();
  await expect(page.getByRole('radio', { name: /^Use .+ from your Tier 1 bundle/u })).toBeChecked();
  await page.getByLabel('I have checked with my coach and they agree to this booking').check();
  await page.getByRole('button', { name: 'Book with bundle' }).click();
  await expect(page.getByText('1 hour from your coaching bundle', { exact: true })).toBeVisible();

  // 3 hours bought, 1 used. Someone else's lesson then uses up the rest.
  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Move booking' })).toBeVisible();
  await expect(page.getByText(/make it longer or shorter\. Your prepaid hours pay the difference\./u)).toBeVisible();
  const remaining = fake!.bundleRemaining;
  fake!.bundleRemaining = 15;
  await page.getByLabel('Session length').selectOption({ label: '1.5 hours' });
  await page.getByText('11:00 am', { exact: true }).click();
  await expect(page.getByText('This needs 30 min more of your prepaid hours, and you have 15 min left. Pick a shorter length, or keep it as it is.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Move booking' })).toBeDisabled();

  fake!.bundleRemaining = remaining;
  await page.getByLabel('Session length').selectOption({ label: '2 hours' });
  await page.getByText('3:00 pm', { exact: true }).click();
  await expect(page.getByRole('heading', { name: /^New time: .*, 3:00 pm, for 2 hours, Chen Coach$/u })).toBeVisible();
  await expect(page.getByText('Uses 1 hour more of your prepaid hours (1 hour left after this).')).toBeVisible();
  await page.getByLabel('I have checked with my coach and they agree to this change').check();
  await expectGoodPage(page, 'make a prepaid 1-1 longer');
  await page.getByRole('button', { name: 'Move booking' }).click();
  await page.waitForURL(/\/bookings\/[^/]+$/u);
  await expect(page.locator('dl')).toContainText('3:00 pm – 5:00 pm');
  await expect(page.getByText('2 hours from your coaching bundle', { exact: true })).toBeVisible();

  // Shorter again: the time goes back.
  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await page.getByLabel('Session length').selectOption({ label: '1 hour' });
  await page.getByText('3:00 pm', { exact: true }).click();
  await expect(page.getByText('Gives 1 hour back to your prepaid hours.')).toBeVisible();
  await page.getByLabel('I have checked with my coach and they agree to this change').check();
  await page.getByRole('button', { name: 'Move booking' }).click();
  await page.waitForURL(/\/bookings\/[^/]+$/u);
  await expect(page.getByText('1 hour from your coaching bundle', { exact: true })).toBeVisible();
  expect(fake!.bundleRemaining).toBe(120);
});

test.describe('when something changes while booking', () => {
  test.skip(!usesFixtures, 'needs an API that can be told to fail');
  const address = (table?: string) => `${home}/confirm?${new URLSearchParams({ kind: 'table', date: day, outlet: 'outlet-bm', start: `${day}T02:00:00.000Z`, minutes: '60', ...(table && { table }) })}`;

  test('someone takes the table first', async ({ page }) => {
    await signIn(page, address('table-3'));
    fake!.nextBooking = 'taken';
    await page.getByRole('button', { name: /^Book with credits$/u }).click();
    await expect(page.getByText('Someone took that time')).toBeVisible();
    await page.getByRole('link', { name: 'Pick another time' }).click();
    await expect(page.getByRole('radio', { name: /^10:00 am/u })).toBeChecked();
  });
  test('“any free table” offers the next one', async ({ page }) => {
    await signIn(page, address());
    await expect(page.getByRole('heading', { level: 1, name: 'Normal Table 1' })).toBeVisible();
    fake!.nextBooking = 'taken';
    await page.getByRole('button', { name: /^Book with credits$/u }).click();
    await expect(page.getByText('Normal Table 1 was just taken. Normal Table 2 is free instead. Check it, then book.')).toBeVisible();
    await page.getByRole('button', { name: /^Book with credits$/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Normal Table 2' })).toBeVisible();
    await expect(page.getByText('You’re booked')).toBeVisible();
  });
  test('the price changes', async ({ page }) => {
    await signIn(page, address('table-3'));
    fake!.nextBooking = 'price';
    await page.getByRole('button', { name: /^Book with credits$/u }).click();
    await expect(page.getByText('The details of this booking changed. Check them, then book.')).toBeVisible();
  });
  test('credits run out and general top-ups are offered', async ({ page }) => {
    await signIn(page, address('table-3'));
    fake!.nextBooking = 'credits';
    await page.getByRole('button', { name: /^Book with credits$/u }).click();
    await expect(page.getByText('0 credits available. That doesn’t cover this booking.')).toBeVisible();
    const offers = page.getByRole('region', { name: 'Buy credits' });
    await expect(offers.getByRole('listitem')).toHaveCount(2);
    await expect(offers).toContainText('100 credits');
    await expectGoodPage(page, 'not enough credits');
    await expect(page.getByRole('button', { name: /^Go to payment/u })).toBeVisible();
    await offers.getByRole('button', { name: /^Buy 100 credits/u }).click();
    await page.waitForURL(/\/orders\/order-9\?next=/u);
  });
  test('credits run out while making a booking longer', async ({ page }) => {
    await signIn(page, address('table-3'));
    await page.getByRole('button', { name: /^Book with credits$/u }).click();
    await page.getByRole('link', { name: 'Move', exact: true }).click();
    await page.getByText('1.5 hours', { exact: true }).click();
    await page.getByText('10:00 am', { exact: true }).click();
    await expect(page.getByText('This costs 6 credits more, taken from your credits.')).toBeVisible();
    fake!.balance = 0;
    await page.getByRole('button', { name: 'Move booking' }).click();
    // Asked again, the page says what is short, and nothing moved.
    await expect(page.getByText('This costs 6 credits more, and you have 0 credits at this club. Buy more, or pick a time or length that costs less.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Move booking' })).toBeDisabled();
    expect(fake!.bookings[0]!.endAt).toBe(`${day}T03:00:00.000Z`);
  });
  test('the full club balance can pay for a class', async ({ page }) => {
    await signIn(page, `${home}/classes`);
    await page.getByRole('link', { name: /^Book Beginner class/u }).first().click();
    await expect(page.getByText('232 credits available. 162 credits left after booking.')).toBeVisible();
  });
  test('a player with an eligible balance can pay separately for this booking', async ({ page }) => {
    await signIn(page, address('table-3'));
    await expect(page.getByRole('radio', { name: /^Use \d+ credits/u })).toBeChecked();
    await page.getByRole('radio', { name: /^Pay S\$12 for this booking/u }).check();
    await page.getByRole('button', { name: /^Go to payment/u }).click();
    await page.waitForURL(/\/orders\/order-1$/u);
    await page.goto('/bookings/place-1');
    await expect(page.getByRole('timer')).toContainText(/14:\d\d left to pay/u);
    await expect(page.getByRole('link', { name: 'Pay S$12' })).toHaveAttribute('href', '/orders/order-1');
    await expectGoodPage(page, 'not paid yet');
  });
});
