import type { Server } from 'node:http';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CLUB_SLUG } from './fixtures/club';
import { installFakeApi, serveRenderedPages } from './fixtures';
import { clubDay, signIn } from './fixtures/pages';

/**
 * The player side on a phone: what a thumb can reach and what a wrong link
 * says. Works with the real API and with E2E_FIXTURES=1.
 */
const home = `/c/${CLUB_SLUG}`;
test.use({ contextOptions: { reducedMotion: 'reduce' } });

let server: Server | null = null;
test.beforeAll(async () => { server = await serveRenderedPages(); });
test.afterAll(() => { server?.closeAllConnections(); server?.close(); });
test.beforeEach(async ({ page }) => { await installFakeApi(page); });

/** Fully on screen and not under a bar fixed to the bottom. */
const reachable = (locator: Locator) => locator.evaluate(element => {
  const box = element.getBoundingClientRect();
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return box.top >= 0 && box.bottom <= window.innerHeight && (element === top || element.contains(top));
});
const isPhone = (page: Page) => page.viewportSize()!.width < 768;

test('moving a booking on a phone: the bar leads from the new time to what changes', async ({ page }) => {
  test.skip(!isPhone(page), 'The bar is for phones; wider screens show the change beside the times');
  await signIn(page, `${home}/tables?date=${clubDay(6)}`);
  await page.getByText('11:00 am', { exact: true }).click();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.getByRole('button', { name: /^Book with credits$/u }).click();
  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Move booking' })).toBeVisible();

  await page.getByText('2:30 pm', { exact: true }).click();
  // The Move button is far below the times and tables; the bar says what was picked.
  const review = page.getByRole('button', { name: 'Review' });
  await expect(review).toBeVisible();
  expect(await reachable(review)).toBe(true);
  await expect(page.locator('.sticky').filter({ has: review })).toContainText(/New time: .*2:30 pm/u);
  const move = page.getByRole('button', { name: 'Move booking' });
  expect(await reachable(move)).toBe(false);

  await review.click();
  await expect.poll(() => reachable(move)).toBe(true);
  await expect(page.getByRole('heading', { name: /^New time: .*2:30 pm/u })).toBeFocused();
  // Once what changes is on screen the bar steps aside, keeping its space.
  await expect(review).toBeHidden();

  // A reload keeps the new time, and the bar with it.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Review' }).click();
  await move.click();
  await expect(page.locator('dl')).toContainText('2:30 pm – 3:30 pm');
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('a link to a booking or payment that isn’t there says so, with the way on', async ({ page }) => {
  await signIn(page, '/bookings');
  for (const [path, heading, link, to] of [
    ['/bookings/no-such-place', 'We can’t find this booking', 'See my bookings', '/bookings'],
    ['/bookings/no-such-place/move', 'We can’t find this booking', 'See my bookings', '/bookings'],
    ['/orders/no-such-order', 'We can’t find this payment', 'See my wallet', '/wallet'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    // Trying again could never work, so it isn't offered.
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: link })).toHaveAttribute('href', to);
  }
  // An outage still offers to try again.
  await page.route('**/api/me/bookings/busy-place', route => route.fulfill({ status: 503, json: { error: 'Courtly is busy. Try again in a minute.' } }));
  await page.goto('/bookings/busy-place');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('account details say what is wrong beside the box, not in a bubble the keyboard hides', async ({ page }) => {
  await signIn(page, '/account');
  const name = page.getByLabel('Name', { exact: true });
  await name.fill('P');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Type your name, at least 2 letters.')).toBeVisible();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await name.fill('Pat');
  await expect(page.getByText('Type your name, at least 2 letters.')).toHaveCount(0);
});
