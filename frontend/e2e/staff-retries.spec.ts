import { expect, test, type Page } from '@playwright/test';
import type { AddPlaceInput, BookingOptions, CalendarBooking, ManageOrder, RefundOrderInput, Sellable } from '../src/lib/contract';
const club = 'sample-club';
const manage = `/api/clubs/${club}/manage`;
async function signIn(page: Page) {
  expect((await page.request.post('/api/auth/login', { data: { email: 'owner@sample.test', password: 'courtly-sample' } })).ok()).toBe(true);
}

test('retrying Add after a lost answer keeps one seat and sale, while another Add is a new person', async ({ page }) => {
  await signIn(page);
  const options = await (await page.request.get(`${manage}/booking-options`)).json() as BookingOptions;
  const date = new Date(Date.now() + (100 + Math.floor(Math.random() * 200)) * 86_400_000).toISOString().slice(0, 10);
  const response = await page.request.post(`${manage}/bookings`, { data: {
    kind: 'CLASS', outletId: options.outlets[0].id, tableIds: [options.outlets[0].floors[0].tables[4].id],
    startAt: `${date}T01:00:00.000Z`, classTypeId: options.classTypes[0].id, memberId: null, weeks: 1, notes: '',
  } });
  expect(response.ok()).toBe(true);
  const { bookings: [booking] } = await response.json() as { bookings: CalendarBooking[] };
  const name = `Wen retry ${Date.now()}`;
  const sent: AddPlaceInput[] = [];
  await page.route(`**${manage}/bookings/${booking.id}/places`, async route => {
    sent.push(route.request().postDataJSON() as AddPlaceInput);
    const answer = await route.fetch();
    expect(answer.ok()).toBe(true);
    if (sent.length === 1) await route.fulfill({ status: 502, json: { error: 'The answer was lost. Try again.' } });
    else await route.fulfill({ response: answer });
  });
  await page.goto(`/manage/${club}/calendar?date=${date}&booking=${booking.id}`);
  const drawer = page.getByRole('dialog', { name: options.classTypes[0].name });
  const fill = async () => {
    await drawer.getByRole('button', { name: 'Add someone', exact: true }).click();
    await drawer.getByText('A walk-in', { exact: true }).click();
    await drawer.getByLabel('Walk-in’s name').fill(name);
    await drawer.getByLabel('Amount taken', { exact: true }).fill('10');
  };
  await fill();
  await drawer.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(drawer.getByRole('alert')).toContainText('The answer was lost');
  await drawer.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(drawer.getByRole('heading', { name: 'Add someone to this class' })).toHaveCount(0);
  expect(sent[0].idempotencyKey).toBeTruthy();
  expect(sent[1]).toEqual(sent[0]);
  const current = async () => (await (await page.request.get(`${manage}/bookings/${booking.id}`)).json()) as CalendarBooking;
  expect((await current()).places).toHaveLength(1);
  await fill();
  await drawer.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(async () => (await current()).places.length).toBe(2);
  expect(sent[2].idempotencyKey).not.toBe(sent[0].idempotencyKey);
  const sales = await (await page.request.get(`${manage}/orders?search=${encodeURIComponent(name)}`)).json() as { items: ManageOrder[] };
  expect(sales.items.filter(order => order.placeId && order.amount === 1000)).toHaveLength(2);
  expect((await page.request.post(`${manage}/bookings/${booking.id}/cancel`, { data: { reason: 'Retry test finished', series: false } })).ok()).toBe(true);
});

test('retrying a partial refund after a lost answer returns the same refund, while reopening starts a new one', async ({ page }) => {
  await signIn(page);
  const catalogue = await (await page.request.get(`${manage}/sellable`)).json() as Sellable;
  const players = await (await page.request.get(`${manage}/players?search=player@sample.test`)).json() as { items: Array<{ userId: string }> };
  const tag = `refund-retry-${Date.now()}`;
  const sold = await page.request.post(`${manage}/players/${players.items[0].userId}/sales`, { data: {
    idempotencyKey: tag, item: { kind: 'PACKAGE', packageId: catalogue.packages[0].id }, amount: 10000, note: tag,
  } });
  expect(sold.ok()).toBe(true);
  const sales = await (await page.request.get(`${manage}/orders?search=${encodeURIComponent(tag)}`)).json() as { items: ManageOrder[] };
  const order = sales.items[0];
  expect(order).toBeTruthy();
  const sent: RefundOrderInput[] = [];
  await page.route(`**${manage}/orders/${order.id}/refund`, async route => {
    sent.push(route.request().postDataJSON() as RefundOrderInput);
    const answer = await route.fetch();
    expect(answer.ok()).toBe(true);
    if (sent.length === 1) await route.fulfill({ status: 502, json: { error: 'The answer was lost. Try again.' } });
    else await route.fulfill({ response: answer });
  });
  await page.goto(`/manage/${club}/orders`);
  await page.getByLabel('Search by player, item or receipt number').fill(tag);
  const row = page.getByRole('listitem').filter({ hasText: tag });
  await expect(row).toHaveCount(1);
  const fill = async () => {
    await row.getByRole('button', { name: /^Refund / }).click();
    await page.getByRole('dialog').getByLabel('How much').fill('10');
    await page.getByRole('dialog').getByLabel('Reason').fill('Partial return');
  };
  await fill();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Refund S$10', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('The answer was lost');
  await dialog.getByRole('button', { name: 'Refund S$10', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(sent[0].idempotencyKey).toBeTruthy();
  expect(sent[1]).toEqual(sent[0]);
  await expect(row).toContainText('S$10 refunded');
  await fill();
  await dialog.getByRole('button', { name: 'Refund S$10', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('S$20 refunded');
  expect(sent[2].idempotencyKey).not.toBe(sent[0].idempotencyKey);
});
