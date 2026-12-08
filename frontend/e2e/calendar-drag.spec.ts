import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { BookingOptions, CalendarBooking } from '../src/lib/contract';

/** Dragging bookings on the desk's day grid (owner decision, 2026-12-08). Every
 * journey uses its own far-off day and cancels what it made, so it can repeat. */
const club = 'sample-club';
const manage = `/api/clubs/${club}/manage`;
const ROW = 28;
const signIn = async (page: Page) => {
  expect((await page.request.post('/api/auth/login', { data: { email: 'owner@sample.test', password: 'courtly-sample' } })).ok()).toBe(true);
};
const someDay = () => new Date(Date.now() + (300 + Math.floor(Math.random() * 300)) * 86_400_000).toISOString().slice(0, 10);
/** An hour on the club's clock (Singapore, UTC+8). */
const at = (date: string, hour: number) => new Date(`${date}T${String(hour - 8).padStart(2, '0')}:00:00.000Z`).toISOString();
const book = async (page: Page, data: Record<string, unknown>) => {
  const answer = await page.request.post(`${manage}/bookings`, { data: { weeks: 1, notes: '', ...data } });
  expect(answer.ok(), await answer.text()).toBe(true);
  return (await answer.json() as { bookings: CalendarBooking[] }).bookings[0];
};
const read = async (page: Page, id: string) => await (await page.request.get(`${manage}/bookings/${id}`)).json() as CalendarBooking;
const cancel = async (page: Page, id: string) => expect((await page.request.post(`${manage}/bookings/${id}/cancel`, { data: { reason: '', series: false } })).ok()).toBe(true);
/** Press, move in small steps as a hand does, and let go. `from` is a point on the block. */
const drag = async (page: Page, block: Locator, from: 'middle' | 'bottom', dx: number, dy: number, { escape = false } = {}) => {
  await block.scrollIntoViewIfNeeded();
  const box = (await block.boundingBox())!;
  const x = box.x + box.width / 2; const y = from === 'bottom' ? box.y + box.height - 3 : box.y + 10;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  if (escape) await page.keyboard.press('Escape');
  await page.mouse.up();
};

test.beforeEach(async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'Dragging is on the wide day grid; phones use Move or change in the booking.');
  await signIn(page);
});

test('the desk drags a booking to a later time and another table, then makes it longer', async ({ page }) => {
  const options = await (await page.request.get(`${manage}/booking-options`)).json() as BookingOptions;
  const tables = options.outlets[0].floors.flatMap(floor => floor.tables).sort((a, b) => a.number - b.number);
  const date = someDay();
  const booking = await book(page, { kind: 'TABLE', outletId: options.outlets[0].id, startAt: at(date, 19), tableIds: [tables[1].id], minutes: 60, for: { walkIn: 'Walk-in Wen' }, method: 'FREE' });
  try {
    await page.goto(`/manage/${club}/calendar?date=${date}`);
    const block = page.getByRole('button', { name: /^Walk-in Wen, Table booking, Normal Table 2, 7:00 pm/ });

    // Escape puts it back, and a plain press still opens it.
    await drag(page, block, 'middle', 0, 3 * ROW, { escape: true });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await block.click();
    await expect(page.getByRole('dialog', { name: 'Table booking' })).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();

    // Down an hour and one column to the right.
    const column = (await page.getByRole('group', { name: /Table 3$/ }).boundingBox())!.x - (await page.getByRole('group', { name: /Table 2$/ }).boundingBox())!.x;
    await drag(page, block, 'middle', column, 2 * ROW);
    const confirm = page.getByRole('dialog', { name: 'Move Walk-in Wen?' });
    await expect(confirm.getByText(/7:00 pm – 8:00 pm, Normal Table 2$/)).toBeVisible();
    await expect(confirm.getByText(/8:00 pm – 9:00 pm, Normal Table 3$/)).toBeVisible();
    await expect(confirm.getByText('Walk-in Wen has no account, so please tell them yourself.')).toBeVisible();
    expect((await new AxeBuilder({ page }).include('[role=dialog]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations.map(found => found.id)).toEqual([]);
    await confirm.getByRole('button', { name: 'Move it' }).click();
    await expect(confirm).toBeHidden();
    await expect.poll(async () => { const now = await read(page, booking.id); return [now.startAt, now.endAt, now.tables.map(table => table.number)]; })
      .toEqual([at(date, 20), at(date, 21), [3]]);

    // The bottom edge makes it two hours long.
    const moved = page.getByRole('button', { name: /^Walk-in Wen, Table booking, Normal Table 3, 8:00 pm/ });
    await drag(page, moved, 'bottom', 0, 2 * ROW);
    const longer = page.getByRole('dialog', { name: 'Change the length of Walk-in Wen?' });
    await expect(longer.getByText('From 1 hour to 2 hours. Nothing changes until you confirm.')).toBeVisible();
    await longer.getByRole('button', { name: 'Change it' }).click();
    await expect(longer).toBeHidden();
    await expect.poll(async () => { const now = await read(page, booking.id); return [now.startAt, now.endAt]; }).toEqual([at(date, 20), at(date, 22)]);
    await expect(page.getByRole('button', { name: /^Walk-in Wen, Table booking, Normal Table 3, 8:00 pm/ })).toHaveAttribute('aria-label', /8:00 pm – 10:00 pm/);
  } finally { await cancel(page, booking.id); }
});

test('moving a 1-1 waits for the tick that the player agrees', async ({ page }) => {
  const options = await (await page.request.get(`${manage}/booking-options`)).json() as BookingOptions;
  const coach = options.coaches[0];
  const date = someDay();
  const booking = await book(page, {
    kind: 'COACHING', outletId: options.outlets[0].id, startAt: at(date, 15), tableIds: [], memberId: coach.memberId,
    ...(coach.hourlyPrice !== undefined ? { minutes: 60 } : { coachingTypeId: options.coachingTypes[0].id }), for: { walkIn: 'Walk-in Sam' }, method: 'FREE',
  });
  try {
    await page.goto(`/manage/${club}/calendar?date=${date}`);
    await drag(page, page.getByRole('button', { name: /^Walk-in Sam, 1-1 coaching with / }).first(), 'middle', 0, 2 * ROW);
    const confirm = page.getByRole('dialog', { name: 'Move Walk-in Sam?' });
    await expect(confirm.getByText(/4:00 pm – 5:00 pm, /)).toBeVisible();
    await expect(confirm.getByText(`${coach.name} is told.`)).toBeVisible();
    const tick = confirm.getByLabel('I have checked with Walk-in Sam and they agree to this change');
    await expect(confirm.getByRole('button', { name: 'Move it' })).toBeDisabled();
    await tick.check();
    await confirm.getByRole('button', { name: 'Move it' }).click();
    await expect(confirm).toBeHidden();
    await expect.poll(async () => (await read(page, booking.id)).startAt).toBe(at(date, 16));

    // The drawer offers the same by keyboard, with the same tick and a length.
    await page.goto(`/manage/${club}/calendar?date=${date}&booking=${booking.id}`);
    const drawer = page.getByRole('dialog', { name: /1-1/ });
    await drawer.getByRole('button', { name: 'Move or change' }).click();
    await drawer.getByLabel('Length').selectOption({ label: '1.5 hours' });
    await expect(drawer.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await drawer.getByLabel('I have checked with Walk-in Sam and they agree to this change').check();
    await drawer.getByRole('button', { name: 'Save changes' }).click();
    await expect(drawer.getByText('4:00 pm – 5:30 pm')).toBeVisible();
  } finally { await cancel(page, booking.id); }
});
