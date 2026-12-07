import { expect, request, test, type Page } from '@playwright/test';
import type { ClubSite, MyBooking, StaffBookingInput } from '../src/lib/contract';
import { atClubMinute } from '../src/lib/utils';
import { usesFixtures } from './fixtures';
import { clubDay, expectGoodPage, sampleOwner, signIn } from './fixtures/pages';

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.skip(usesFixtures, 'checks persisted changes through the real API');

async function cancel(page: Page) {
  await page.getByRole('button', { name: 'Cancel booking', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking', exact: true }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
}

test('classes beyond the table advance window survive deep links, paging and booking', async ({ page, baseURL }) => {
  const club: ClubSite = await (await page.request.get('/api/public/clubs/sample-club')).json();
  const day = clubDay(club.rules.advanceDays + 29);
  const owner = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL! } });
  let bookingId: string | null = null;
  try {
    expect((await owner.post('/api/auth/login', { data: sampleOwner })).ok()).toBe(true);
    const data: StaffBookingInput = {
      kind: 'CLASS', classTypeId: club.classTypes[0]!.id, memberId: null,
      outletId: club.outlets[0]!.id, tableIds: [club.outlets[0]!.floors[0]!.tables.at(-1)!.id],
      startAt: atClubMinute(day, 13 * 60, club.timezone).toISOString(), weeks: 1, notes: 'QA later-class regression',
    };
    const made = await owner.post('/api/clubs/sample-club/manage/bookings', { data });
    expect(made.ok(), await made.text()).toBe(true);
    bookingId = (await made.json()).bookings[0].id as string;
    const address = `/c/sample-club/classes?from=${day}`;
    await signIn(page, address);
    const choose = page.locator(`a[href*="class=${bookingId}"]`);
    await expect(choose).toBeVisible();
    await page.reload();
    await expect(choose).toBeVisible();
    await page.getByRole('button', { name: 'Earlier classes' }).click();
    await expect(choose).toHaveCount(0);
    await page.getByRole('button', { name: 'Later classes' }).click();
    await expect(choose).toBeVisible();
    await expectGoodPage(page, 'class beyond table advance window');
    await choose.click();
    await page.getByRole('button', { name: /^Book with credits$/u }).click();
    await expect(page.getByText('You’re booked')).toBeVisible();
    const placeId = new URL(page.url()).pathname.split('/').at(-1)!;
    const stored: MyBooking = await (await page.request.get(`/api/me/bookings/${placeId}`)).json();
    expect(stored).toMatchObject({ kind: 'CLASS', status: 'CONFIRMED', startAt: data.startAt });
    const scheduled = await (await owner.get(`/api/clubs/sample-club/manage/bookings/${bookingId}`)).json();
    expect(scheduled.places.filter((place: { id: string }) => place.id === placeId)).toHaveLength(1);
    await cancel(page);
  } finally {
    if (bookingId) expect((await owner.post(`/api/clubs/sample-club/manage/bookings/${bookingId}/cancel`, {
      data: { reason: 'QA regression finished', series: false },
    })).ok()).toBe(true);
    await owner.dispose();
  }
});

test('a stale equal-price move shows the newer booking before explicit reconfirmation', async ({ page }) => {
  const day = clubDay(9);
  await signIn(page, `/c/sample-club/tables?date=${day}`);
  await page.getByText('10:00 am', { exact: true }).click();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.getByRole('button', { name: /^Book with credits$/u }).click();
  await expect(page.getByText('You’re booked')).toBeVisible();
  const placeId = new URL(page.url()).pathname.split('/').at(-1)!;
  const path = `/api/me/bookings/${placeId}`;
  const original: MyBooking = await (await page.request.get(path)).json();
  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await page.getByText('12:00 pm', { exact: true }).click();
  await expect(page.getByRole('heading', { name: /^New time: .*12:00 pm/u })).toBeVisible();
  const newerTime = atClubMinute(day, 14 * 60, original.club.timezone).toISOString();
  const moved = await page.request.post(`${path}/move`, { data: {
    revision: original.revision, startAt: newerTime, expectedPrice: original.price,
  }, headers: { origin: new URL(page.url()).origin } });
  expect(moved.ok(), await moved.text()).toBe(true);
  await page.getByRole('button', { name: 'Move booking', exact: true }).click();
  await expect(page.getByText('This booking changed while you were choosing. Check its current time before moving it.')).toBeVisible();
  await expect(page.getByText(/^Now: .*2:00 pm/u)).toBeVisible();
  expect((await (await page.request.get(path)).json()).startAt).toBe(newerTime);
  await expectGoodPage(page, 'changed booking move review');
  await page.getByRole('button', { name: 'Move booking', exact: true }).click();
  await page.waitForURL(`/bookings/${placeId}`);
  const stored: MyBooking = await (await page.request.get(path)).json();
  expect(stored.startAt).toBe(atClubMinute(day, 12 * 60, original.club.timezone).toISOString());
  await cancel(page);
});
