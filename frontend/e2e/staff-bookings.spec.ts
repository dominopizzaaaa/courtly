import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { BookingOptions, CalendarBooking, MyBooking } from '../src/lib/contract';

/** The booking desk and a coach at the sample club (`npm run db:seed`). Every
 * journey uses its own far-off day and cancels what it made, so it can repeat. */
const club = 'sample-club';
const manage = `/api/clubs/${club}/manage`;
const signIn = async (page: Page, who: 'owner' | 'coach' | 'player') => {
  const answer = await page.request.post('/api/auth/login', { data: { email: `${who}@sample.test`, password: 'courtly-sample' } });
  expect(answer.ok()).toBe(true);
};
const someDay = (from: number, range: number) => new Date(Date.now() + (from + Math.floor(Math.random() * range)) * 86_400_000).toISOString().slice(0, 10);
const at = (date: string, hour: number) => `${date}T${String(hour - 8).padStart(2, '0')}:00:00.000Z`;
const isPhone = (page: Page) => page.viewportSize()!.width < 1024;
const accessible = async (page: Page) => {
  // A message that is still fading in has no fair contrast yet.
  await page.waitForFunction(() => [...document.querySelectorAll('[data-sonner-toast]')].every(toast => !toast.getAnimations({ subtree: true }).length && getComputedStyle(toast).opacity === '1'));
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations.map(found => [found.id, found.nodes[0]?.html])).toEqual([]);
};
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
const choosePlayer = async (page: Page) => { await page.getByLabel('Player', { exact: true }).fill('Pat'); await page.getByRole('button', { name: /^Pat Player/ }).click(); };

test('the booking desk books, moves and cancels from the calendar', async ({ page }) => {
  await signIn(page, 'owner');
  const date = someDay(80, 200);
  await page.goto(`/manage/${club}/calendar?date=${date}`);
  if (isPhone(page)) {
    await expect(page.getByText('Nothing booked.')).toBeVisible();
    await page.getByRole('button', { name: 'New booking' }).click();
    await page.getByLabel('Start').selectOption({ label: '7 pm' });
    await page.getByRole('checkbox', { name: 'Normal Table 2' }).check({ force: true });
  } else {
    // The free times are one tab stop, then the arrow keys.
    await page.getByRole('button', { name: 'Book Normal Table 1 at 6:30 pm' }).focus();
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('button', { name: 'Book Normal Table 2 at 7 pm' })).toBeFocused();
    await page.keyboard.press('Enter');
  }
  const dialog = page.getByRole('dialog', { name: 'New booking' });
  await expect(dialog.getByText('Choose a player.')).toBeVisible();
  await choosePlayer(page);
  await expect(dialog.getByText('This player has enough credits.')).toBeVisible();
  await expect(dialog.getByText('12 credits')).toBeVisible();
  await accessible(page);
  await dialog.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(dialog).toBeHidden();

  const booking = page.getByRole('button', { name: /^Pat Player, Table booking, Table 2, 7:00 PM/ });
  await booking.click();
  const drawer = page.getByRole('dialog', { name: 'Table booking' });
  await expect(drawer.getByText('Confirmed')).toBeVisible();
  await accessible(page);
  await drawer.getByRole('button', { name: 'Move or change' }).click();
  await drawer.getByLabel('Start').selectOption({ label: '8 pm' });
  await drawer.getByRole('button', { name: 'Save changes' }).click();
  await expect(drawer.getByText('8:00 PM – 9:00 PM')).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();

  // A weekly block runs into it and says so before anything is booked.
  await page.getByRole('button', { name: 'New booking' }).click();
  await dialog.getByText('Block', { exact: true }).click();
  await dialog.getByLabel('Date').fill(new Date(Date.parse(date) - 7 * 86_400_000).toISOString().slice(0, 10));
  await dialog.getByLabel('Start').selectOption({ label: '8 pm' });
  await dialog.getByRole('checkbox', { name: 'Normal Table 2' }).check({ force: true });
  await dialog.getByLabel('Repeat every week').check();
  await expect(dialog.getByText(/8:00 pm \(Table 2 is taken\)/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Block 4 dates' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Leave it out' }).click();
  await expect(dialog.getByText(/^Left out: /)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Block 3 dates' })).toBeEnabled();
  // Another first day is another series, so nothing is left out of it.
  await dialog.getByLabel('Date').fill(new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10));
  await expect(dialog.getByRole('button', { name: 'Block 4 dates' })).toBeEnabled();
  await page.getByRole('button', { name: 'Close dialog' }).click();

  await page.getByRole('button', { name: /^Pat Player, Table booking, Table 2, 8:00 PM/ }).click();
  await drawer.getByRole('button', { name: 'Cancel booking' }).click();
  await drawer.getByLabel('Reason').fill('Floor repairs');
  await drawer.getByRole('button', { name: 'Cancel it' }).click();
  await expect(drawer.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('button', { name: /^Pat Player, Table booking/ })).toHaveCount(0);
  // Cancelled ones stay within reach, for giving credits back later.
  await expect(drawer).toBeHidden();
  await page.getByRole('main').getByText(/^Cancelled \(\d+\)$/).click();
  await page.getByRole('button', { name: /^Pat Player, Table booking, cancelled, Table 2, 8:00 PM/ }).first().click();
  await expect(drawer.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByText('Week', { exact: true }).click();
  await expect(page.getByText('Nothing booked').filter({ visible: true }).first()).toBeVisible();
  await accessible(page); await noSideScroll(page);
});

test('a coach answers a request and books a session with the player’s credits', async ({ page, browser, baseURL }) => {
  const playerPage = await browser.newPage({ baseURL });
  await signIn(playerPage, 'player'); await signIn(page, 'coach');
  const options = await (await page.request.get(`${manage}/booking-options`)).json() as BookingOptions;
  const date = someDay(5, 50); const hour = 8 + Math.floor(Math.random() * 12);
  const request = await (await playerPage.request.post(`/api/clubs/${club}/bookings`, { data: {
    target: { kind: 'COACHING', coachingTypeId: options.coachingTypes[0].id, memberId: options.coaches[0].memberId, outletId: options.outlets[0].id, startAt: at(date, hour) },
    method: 'CREDITS', expectedPrice: 8000, idempotencyKey: `e2e-${Date.now()}-${Math.random()}`,
  } })).json() as MyBooking;
  expect(request.status).toBe('REQUESTED');

  await page.goto(`/manage/${club}`);
  await expect(page.getByRole('heading', { name: /Waiting for an answer \(/ })).toBeVisible();
  await expect(page.getByText('Taken this month')).toHaveCount(0);
  await accessible(page); await noSideScroll(page);
  const when = new Intl.DateTimeFormat('en-SG', { day: 'numeric', month: 'short', timeZone: 'Asia/Singapore' }).format(new Date(request.startAt));
  const card = page.getByRole('listitem').filter({ hasText: 'Pat Player asked for' }).filter({ hasText: when });
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(card).toHaveCount(0);
  expect((await (await playerPage.request.get(`/api/me/bookings/${request.placeId}`)).json() as MyBooking).status).toBe('CONFIRMED');

  // The coach's own form has no walk-ins, prices or other payments.
  const own = someDay(80, 200);
  await page.goto(`/manage/${club}/calendar?date=${own}`);
  await page.getByRole('button', { name: 'Book a 1-1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Book a 1-1 session' });
  await expect(dialog.getByText('Paid at the counter')).toHaveCount(0);
  await dialog.getByLabel('Start').selectOption({ label: '11 pm' });
  await choosePlayer(page);
  await expect(dialog.getByText('This player has enough credits.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Pat Player, 1-1 coaching with Chen Coach/ })).toBeVisible();

  const { bookings } = await (await page.request.get(`${manage}/calendar?from=${own}&to=${own}`)).json() as { bookings: CalendarBooking[] };
  const accepted = await (await page.request.get(`${manage}/calendar?from=${date}&to=${date}`)).json() as { bookings: CalendarBooking[] };
  for (const booking of [...bookings, ...accepted.bookings].filter(candidate => !candidate.detailsHidden && candidate.kind === 'COACHING')) {
    expect((await page.request.post(`${manage}/bookings/${booking.id}/cancel`, { data: { reason: '', series: false } })).ok()).toBe(true);
  }
  await playerPage.close();
});

test('on a phone the menu opens wherever the page is scrolled to', async ({ page }) => {
  test.skip(!isPhone(page));
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/settings`);
  await page.getByRole('heading', { name: 'History of changes' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('link', { name: 'Calendar' })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: 'Calendar' })).toBeHidden();
});

test('tables now shows who is playing and takes a walk-in', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/live`);
  await expect(page.getByRole('heading', { name: /of 8 tables free/ })).toBeVisible();
  await accessible(page); await noSideScroll(page);
  await page.getByRole('group', { name: 'Map of Main hall' }).getByRole('button', { name: /Table 3\. Free/ }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'New booking' });
  await dialog.getByText('A walk-in').click();
  await dialog.getByLabel('Walk-in’s name').fill('Walk-in Wen');
  await dialog.getByText('Free', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(page.getByText(/^Walk-in Wen until/)).toBeVisible();
  await page.getByRole('button', { name: 'Open the booking on Table 3' }).click();
  const drawer = page.getByRole('dialog', { name: 'Table booking' });
  await drawer.getByText('Came', { exact: true }).click();
  await drawer.getByRole('button', { name: 'Cancel booking' }).click();
  await drawer.getByRole('button', { name: 'Cancel it' }).click();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('button', { name: 'Book or block Table 3 now' })).toBeVisible();
});
