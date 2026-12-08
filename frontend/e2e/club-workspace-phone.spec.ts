import { expect, test, type Page } from '@playwright/test';

/**
 * The club workspace and Coaching on a phone: what is pressed most at the desk fits a
 * 320px screen, and the desk's searches survive opening a player and coming Back.
 * Runs against the seeded sample club and changes nothing in it.
 */
const club = 'sample-club';
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const signIn = async (page: Page, who: 'owner' | 'coach') => {
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@sample.test`, password: 'courtly-sample' } })).ok()).toBe(true);
};
const right = async (page: Page, locator: ReturnType<Page['locator']>) => { const box = (await locator.boundingBox())!; return box.x + box.width; };
const phoneOnly = () => test.skip(({ viewport }) => (viewport?.width ?? 1440) >= 768, 'Phone layouts only');

test.describe('on a 320px phone', () => {
  phoneOnly();
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 320, height: 640 }));

  test('a coach sees every Coaching tab without scrolling sideways', async ({ page }) => {
    await signIn(page, 'coach');
    await page.goto('/coaching');
    const tabs = page.getByRole('navigation', { name: 'Coaching' });
    for (const name of ['Today', 'Calendar', 'My pay', 'Coach card']) {
      const link = tabs.getByRole('link', { name });
      expect(await right(page, link), `${name} is off the screen`).toBeLessThanOrEqual(320);
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await tabs.getByRole('link', { name: 'Coach card' }).click();
    await expect(page).toHaveURL(/tab=card/);
  });

  test('the calendar keeps its controls to two rows, with Today beside the date', async ({ page }) => {
    await signIn(page, 'owner');
    await page.goto(`/manage/${club}/calendar?date=2027-03-31`);
    const later = page.getByRole('button', { name: 'Later day' });
    const date = page.getByLabel('Date');
    await expect(date).toHaveValue('2027-03-31');
    // Arrows and date share one row.
    expect(Math.abs((await later.boundingBox())!.y - (await date.boundingBox())!.y)).toBeLessThan(8);
    expect(await right(page, later)).toBeLessThanOrEqual(320);
    const today = page.getByRole('button', { name: 'Today' });
    await expect(today).toBeInViewport({ ratio: 1 });
    // The day's bookings start within the first screen, not under a stack of controls.
    expect((await page.getByText('Wed, 31 Mar 2027').boundingBox())!.y).toBeLessThan(420);
    await today.click();
    await expect(page).not.toHaveURL(/date=/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });

  test('table numbers stay beside their kind in the booking form', async ({ page }) => {
    await signIn(page, 'owner');
    await page.goto(`/manage/${club}/calendar?date=2027-03-31`);
    await page.getByRole('button', { name: 'New booking' }).click();
    const dialog = page.getByRole('dialog', { name: 'New booking' });
    const kind = dialog.getByText('Normal', { exact: true });
    const kindRight = await right(page, kind);
    for (const number of [1, 2, 3, 4]) {
      const box = (await dialog.locator('label').filter({ has: page.getByRole('checkbox', { name: `Normal Table ${number}` }) }).boundingBox())!;
      expect(box.x, `Table ${number} dropped under the kind`).toBeGreaterThan(kindRight);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
  });
});

test('the player search survives opening a player and coming back', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/players`);
  const search = page.getByLabel('Search by name, email or phone');
  await search.fill('Pat');
  await expect(page).toHaveURL(/search=Pat/);
  await page.getByRole('link', { name: /Pat Player/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pat Player' })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Search by name, email or phone')).toHaveValue('Pat');
  await page.reload();
  await expect(page.getByLabel('Search by name, email or phone')).toHaveValue('Pat');
  await expect(page.getByRole('link', { name: /Pat Player/ })).toBeVisible();
});

test('the sales filters survive a reload', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/orders`);
  await page.getByText('Refunded', { exact: true }).click();
  await page.getByLabel('From').fill('2026-01-01');
  await expect(page).toHaveURL(/status=REFUNDED/);
  await expect(page).toHaveURL(/from=2026-01-01/);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Refunded' })).toBeChecked();
  await expect(page.getByLabel('From')).toHaveValue('2026-01-01');
  // Paid is the usual view, so it is left out of the address.
  await page.getByText('Paid', { exact: true }).click();
  await expect(page).not.toHaveURL(/status=/);
});
