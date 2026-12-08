import type { Server } from 'node:http';
import { expect, test, type Page } from '@playwright/test';
import type { ApiError, BookingOptions, ClubSite, StaffBookingInput, StaffBookingPreview } from '../src/lib/contract';
import { serveRenderedPages, usesFixtures } from './fixtures';
import { clubDay, expectGoodPage } from './fixtures/pages';

/** A coach books a player's 1-1 from the club's table flow, and pays for it with
 * the player's prepaid hours or credits (owner decisions, 2026-12-08). Nothing
 * here is booked for real, so the journeys can repeat. */
const slug = 'sample-club';
test.use({ contextOptions: { reducedMotion: 'reduce' } });
let server: Server | null = null;
test.beforeAll(async () => { server = await serveRenderedPages(); });
test.afterAll(() => { server?.closeAllConnections(); server?.close(); });

const signInAsCoach = async (page: Page) =>
  expect((await page.request.post('/api/auth/login', { data: { email: 'coach@sample.test', password: 'courtly-sample' } })).ok()).toBe(true);
/** 9 pm on the club's clock (Singapore, UTC+8). */
const ninePm = (date: string) => new Date(`${date}T13:00:00.000Z`).toISOString();
const realClub = async (page: Page) => await (await page.request.get(`/api/public/clubs/${slug}`)).json() as ClubSite;

test('a coach booking a table is asked whether they coach a player, and “Yes” opens the 1-1 form with what they picked', async ({ page }) => {
  test.skip(usesFixtures, 'the coach’s form reads the real club’s outlets and tables');
  await signInAsCoach(page);
  const club = await realClub(page);
  const outlet = club.outlets[0]!;
  const table = outlet.floors.flatMap(floor => floor.tables).find(item => item.number === 8)!;
  const date = clubDay(4);
  const confirm = `/c/${slug}/confirm?${new URLSearchParams({ kind: 'table', date, outlet: outlet.id, start: ninePm(date), minutes: '60', table: table.id })}`;

  await page.goto(confirm);
  await expect(page.getByRole('heading', { name: 'Are you coaching a player in this slot?' })).toBeVisible();
  await expect(page.getByText('If you are, book it as a 1-1 for your player instead. The table is included, so you don’t pay for it.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'How to pay' })).toHaveCount(0);
  await expectGoodPage(page, 'coach asked about a table');

  // "No" carries on as before, with their own credits.
  await page.getByRole('button', { name: 'No, it’s for me' }).click();
  await expect(page.getByRole('heading', { name: 'Who is it for' })).toBeFocused();
  await expect(page.getByText('How to pay')).toBeVisible();

  await page.goto(confirm);
  await page.getByRole('link', { name: 'Yes, book it as a 1-1' }).click();
  await page.waitForURL(url => url.pathname === '/coaching' && url.searchParams.get('book') === '1');
  const url = new URL(page.url());
  expect(Object.fromEntries(url.searchParams)).toEqual({ club: slug, tab: 'calendar', date, outlet: outlet.id, book: '1', start: ninePm(date), minutes: '60', table: table.id });
  const form = page.getByRole('dialog', { name: 'Book a 1-1 session' });
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Date')).toHaveValue(date);
  await expect(form.getByLabel('Start')).toHaveValue(String(21 * 60));
  await expect(form.getByRole('checkbox', { name: 'Private Table 8' })).toBeChecked();
  await expect(form.getByText('The table is included.')).toBeVisible();
  await expectGoodPage(page, 'coach 1-1 form from a table');

  // Closing it leaves the calendar on that day, and a reload doesn't open it again.
  await form.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page).not.toHaveURL(/book=1/u);
  await expect(page).toHaveURL(new RegExp(`date=${date}`, 'u'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a coach’s 1-1 uses the player’s prepaid hours, else their credits, and stops when neither is enough', async ({ page }) => {
  await signInAsCoach(page);
  // The club tools always come from the real API, also with fixtures.
  const options = await (await page.request.get(`/api/clubs/${slug}/manage/booking-options`)).json() as BookingOptions;
  const outlet = options.outlets[0]!;
  const date = clubDay(5);
  // Stand in for the player's packages here. The coach sees what they hold, never credits.
  const status = (left: number, packages = 1): StaffBookingPreview['prepaidStatus'] => ({ tierName: 'Senior', unit: 'MINUTES', left, largest: left, need: 60, dates: 1, packages });
  let answer: Pick<StaffBookingPreview, 'prepaidHours' | 'prepaidStatus' | 'enough'> = { prepaidHours: true, prepaidStatus: status(180, 2), enough: false };
  await page.route(`**/api/clubs/${slug}/manage/bookings/preview`, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json() as StaffBookingPreview, ...answer } });
  });
  const sent: StaffBookingInput[] = [];
  await page.route(`**/api/clubs/${slug}/manage/bookings`, async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON() as StaffBookingInput);
    // The hours ran out between the preview and pressing Book.
    await route.fulfill({ status: 409, json: { error: 'The player has 30 minutes of Senior prepaid time left, and this needs 1 hour. Nothing was booked. Use their credits instead.', code: 'NOT_ENOUGH_HOURS' } satisfies ApiError });
  });

  await page.goto(`/coaching?${new URLSearchParams({ club: slug, tab: 'calendar', date, outlet: outlet.id, book: '1', start: ninePm(date), minutes: '60' })}`);
  const form = page.getByRole('dialog', { name: 'Book a 1-1 session' });
  await expect(form.getByText('This uses the player’s prepaid 1-1 hours when they cover the whole session, otherwise their credits.', { exact: false })).toBeVisible();
  await form.getByLabel('Player', { exact: true }).fill('Pat');
  await form.getByRole('button', { name: /^Pat Player/u }).click();
  await form.getByLabel('I have checked with my student and they agree to this booking').check();

  // Their hours cover it: no credits needed, and what the hours hold is shown.
  await expect(form.getByText('Uses their prepaid 1-1 hours for this coach.')).toBeVisible();
  await expect(form.getByText('Senior prepaid time: 3 hours left in 2 packages, at most 3 hours in one. This needs 1 hour.')).toBeVisible();
  await expect(form.getByText(/9:00 pm – 10:00 pm, from their prepaid hours/u)).toBeVisible();
  await expectGoodPage(page, 'coach 1-1 with prepaid hours');

  // Booked with the hours, which ran out meanwhile: said plainly, and asked again.
  answer = { prepaidHours: false, prepaidStatus: status(30), enough: true };
  await form.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(form.getByText('The player has 30 minutes of Senior prepaid time left, and this needs 1 hour. Nothing was booked. Use their credits instead.')).toBeVisible();
  await expect(form.getByText('Senior prepaid time: 30 min left. This needs 1 hour.')).toBeVisible();
  expect(sent.map(input => 'method' in input && input.method)).toEqual(['BUNDLE']);
  await expect(form.getByText('Their prepaid hours don’t cover this whole session, so it uses their credits. They have enough credits.')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Book', exact: true })).toBeEnabled();

  // Neither the hours nor the credits: the coach can't book it.
  answer = { prepaidHours: false, prepaidStatus: status(0), enough: false };
  await form.getByLabel('Notes for your team').fill('Backhand practice');
  await expect(form.getByText('Their prepaid hours don’t cover this whole session, and they don’t have enough credits for it either. Ask them to top up, or pick a shorter time.')).toBeVisible();
  await expect(form.getByText('No Senior prepaid time left. This needs 1 hour.')).toBeVisible();
  await expect(form.getByText('Not enough prepaid hours or credits')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Book', exact: true })).toBeDisabled();
  await expectGoodPage(page, 'coach 1-1 without hours or credits');
});
