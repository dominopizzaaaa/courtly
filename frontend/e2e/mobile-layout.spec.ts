import { expect, test, type Page } from '@playwright/test';
import type { CalendarBooking, ClubMember, ClubToday, LiveTables, Me } from '../src/lib/contract';

/**
 * Phone layouts with real-world content: long names, a long table kind and
 * text enlarged in the phone's settings. Runs against the seeded sample club;
 * only what is shown is lengthened, by changing the API's answers on the way in.
 */
const club = 'sample-club';
const longName = 'Alexandra Bartholomew Longname-Fernandez de la Cruz';
const longWord = 'Christopher Wolfeschlegelsteinhausenbergerdorff';
const longClub = 'Bukit Merah Table Tennis and Sports Development Academy 新加坡乒乓球学院 🏓';

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.skip(({ viewport }) => (viewport?.width ?? 1440) >= 768, 'Phone layouts only');

const signIn = async (page: Page, who: 'owner' | 'player') => {
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@sample.test`, password: 'courtly-sample' } })).ok()).toBe(true);
};
/** Nothing on the page is wider than the screen, and the page does not pan sideways. */
const fitsScreen = async (page: Page) => {
  const wide = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll('main *, nav *')].filter(element => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.right > width + 1 && getComputedStyle(element).visibility !== 'hidden';
    }).map(element => (element as HTMLElement).innerText?.slice(0, 40) || element.tagName).slice(0, 5);
  });
  expect(wide, 'wider than the screen').toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'scrolls sideways').toBeLessThanOrEqual(0);
};
const largeText = (page: Page) => page.addStyleTag({ content: 'html { font-size: 200% !important }' });
/** A walk-in on Table 2 from a little while ago until a little later today. */
const walkIn = (tableId: string): CalendarBooking => {
  const now = Date.now();
  return {
    id: 'mobile-layout-walk-in', kind: 'TABLE', startAt: new Date(now - 1_800_000).toISOString(), endAt: new Date(now + 1_800_000).toISOString(),
    outletId: '', tables: [{ id: tableId, number: 2, tierName: 'Normal' }], title: 'Table booking', coach: null, classTypeId: null, coachingTypeId: null, capacity: null,
    seriesId: null, notes: '', detailsHidden: false,
    places: [{ id: 'mobile-layout-place', userId: null, name: longName, guestName: '', guestAge: null, phone: '', status: 'CONFIRMED', method: 'COUNTER',
      price: 1200, attendance: 'UNMARKED', holdExpiresAt: null, moveToStartAt: null, freeCancelUntil: null }],
  };
};

test('the desk reads long names whole on Today and Tables now', async ({ page }) => {
  await signIn(page, 'owner');
  await page.route('**/api/auth/me', async route => {
    const me: Me = await (await route.fetch()).json();
    await route.fulfill({ json: { ...me, clubs: me.clubs.map(role => ({ ...role, name: longClub })) } });
  });
  let tableId = '';
  await page.route(`**/api/clubs/${club}/manage/live?*`, async route => {
    const live: LiveTables = await (await route.fetch()).json();
    tableId = live.tables[1]!.tableId;
    live.tables[1]!.current = walkIn(tableId);
    await route.fulfill({ json: live });
  });
  await page.goto(`/manage/${club}/live`);
  const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Open the booking on Table 2' }) });
  const until = row.getByText(`${longName} until`);
  await expect(until).toBeVisible();
  // The end time is the point of the line: it must not be cut off.
  expect(await until.evaluate(line => line.scrollWidth - line.clientWidth)).toBeLessThanOrEqual(0);
  await fitsScreen(page);
  // A long club name is shortened in the top bar; More in the bottom bar keeps its word whole:
  // an icon over one line of text (since 5.26.0), never a second line.
  expect((await page.getByRole('button', { name: 'More' }).boundingBox())!.height).toBeLessThanOrEqual(64);

  await page.route(`**/api/clubs/${club}/manage/today`, async route => {
    const today: ClubToday = await (await route.fetch()).json();
    today.sessionsToday = [walkIn(tableId || 'table'), ...today.sessionsToday];
    await route.fulfill({ json: today });
  });
  await page.goto(`/manage/${club}`);
  await expect(page.getByRole('button', { name: new RegExp(`^${longName}`, 'u') })).toBeVisible();
  await fitsScreen(page);
  // Big enough to press with a finger.
  for (const name of ['See sales', 'See coach pay', 'Open calendar']) expect((await page.getByRole('link', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('a single very long word in a name never widens a 320px page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signIn(page, 'owner');
  await page.route(`**/api/clubs/${club}/manage/members`, async route => {
    const members: ClubMember[] = await (await route.fetch()).json();
    await route.fulfill({ json: members.map(member => ({ ...member, name: longWord })) });
  });
  await page.goto(`/manage/${club}/team`);
  await expect(page.getByText(longWord).first()).toBeVisible();
  await fitsScreen(page);
});

test('with text enlarged, every club link and the day arrows stay on a 360px screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`/c/${club}/tables`);
  await largeText(page);
  const width = 360;
  const links = page.getByRole('navigation', { name: /Bukit Merah/u }).getByRole('link');
  for (const link of await links.all()) {
    const box = (await link.boundingBox())!;
    expect(box.x + box.width, `${await link.innerText()} is off the screen`).toBeLessThanOrEqual(width);
  }
  for (const name of ['Earlier days', 'Later days']) {
    const box = (await page.getByRole('button', { name }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
  await fitsScreen(page);
  // The links still lead where they say.
  await links.filter({ hasText: '1-1' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '1-1 coaching' })).toBeVisible();
});

test('with text enlarged, club setup stays inside the screen', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/settings`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await largeText(page);
  await fitsScreen(page);
});

test('with text enlarged, the bottom menu keeps its four links on a 320px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signIn(page, 'player');
  await page.goto('/wallet');
  await largeText(page);
  const menu = page.getByRole('navigation', { name: 'Main' }).last();
  for (const name of ['Clubs', 'My bookings', 'Credits', 'Account']) {
    const box = (await menu.getByRole('link', { name }).boundingBox())!;
    expect(box.x + box.width, `${name} is off the screen`).toBeLessThanOrEqual(320);
  }
  await fitsScreen(page);
});

test('with text enlarged, a request waiting on Today can still be answered', async ({ page }) => {
  await signIn(page, 'owner');
  await page.route(`**/api/clubs/${club}/manage/today`, async route => {
    const today: ClubToday = await (await route.fetch()).json();
    const request = walkIn('table');
    const later = Date.now() + 3 * 86_400_000;
    today.requests = [{ ...request, id: 'mobile-layout-request', kind: 'COACHING', title: '1-1 coaching', startAt: new Date(later).toISOString(), endAt: new Date(later + 3_600_000).toISOString(),
      coach: { memberId: 'coach', name: 'Chen Coach' }, places: [{ ...request.places[0]!, name: 'Pat Player', status: 'REQUESTED', method: 'CREDITS', holdExpiresAt: new Date(Date.now() + 86_400_000).toISOString() }] }];
    await route.fulfill({ json: today });
  });
  await page.goto(`/manage/${club}`);
  await expect(page.getByRole('button', { name: 'Accept' })).toBeVisible();
  await largeText(page);
  for (const name of ['Accept', 'Decline']) {
    const box = (await page.getByRole('button', { name }).boundingBox())!;
    expect(box.x + box.width, `${name} is off the screen`).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await fitsScreen(page);
});

test('a sheet moves above an iPhone keyboard, and back down when it closes', async ({ page }) => {
  // Safari shrinks the visual viewport for its keyboard; this stand-in lets the test open and close one.
  await page.addInitScript(() => {
    const view = new EventTarget() as EventTarget & Record<string, number>;
    Object.assign(view, { width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { get: () => view });
    (window as unknown as { keyboard: (open: boolean) => void }).keyboard = open => { view.height = open ? innerHeight - 330 : innerHeight; view.dispatchEvent(new Event('resize')); };
  });
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/calendar`);
  await page.getByRole('button', { name: 'New booking' }).click();
  const sheet = page.getByRole('dialog', { name: 'New booking' });
  const notes = sheet.getByLabel('Notes for your team');
  await notes.focus();
  await page.evaluate(() => (window as unknown as { keyboard: (open: boolean) => void }).keyboard(true));
  const visible = await page.evaluate(() => innerHeight - 330);
  await expect.poll(async () => { const box = (await sheet.boundingBox())!; return box.y <= 8 && box.y + box.height <= visible; }, { message: 'the sheet sits between the top of the screen and the keyboard' }).toBe(true);
  await expect.poll(async () => { const field = (await notes.boundingBox())!; return field.y >= 0 && field.y + field.height <= visible; }, { message: 'the field being typed in is above the keyboard' }).toBe(true);
  await page.evaluate(() => (window as unknown as { keyboard: (open: boolean) => void }).keyboard(false));
  await expect.poll(async () => { const now = (await sheet.boundingBox())!; return Math.round(now.y + now.height); }).toBe(await page.evaluate(() => innerHeight));
});

/** The chosen value of a menu is drawn whole: its text fits between the menu's paddings. */
const showsItsValue = async (page: Page, name: string) => {
  const select = page.getByRole('combobox', { name }).first();
  await expect(select).toBeVisible();
  const [needs, has] = await select.evaluate((menu: HTMLSelectElement) => {
    const style = getComputedStyle(menu);
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return [pen.measureText(menu.selectedOptions[0]?.text ?? '').width, menu.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)];
  });
  expect(has, `${name} is too narrow to show its value`).toBeGreaterThanOrEqual(needs - 1);
};
const tall = async (page: Page, control: ReturnType<Page['getByRole']>, what: string) => {
  const box = (await control.first().boundingBox())!;
  expect(box.height, `${what} is too short for a finger`).toBeGreaterThanOrEqual(44);
  return box;
};

test('small buttons, menu links and links standing alone are 44px under a finger', async ({ page }) => {
  test.skip(!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)), 'needs a touch screen');
  await page.goto('/login');
  await tall(page, page.getByRole('link', { name: 'Forgot your password?' }), 'Forgot your password?');
  await page.goto('/');
  await tall(page, page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: 'Find a club' }), 'A footer link');
  await tall(page, page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Clubs' }), 'Clubs in the top bar');

  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/tables`);
  await tall(page, page.getByRole('button', { name: 'Edit Normal' }), 'Edit');
  await page.getByRole('button', { name: 'Change hours' }).click();
  const dialog = page.getByRole('dialog');
  // It sits beside two menus, which used to squeeze it to 16px.
  const add = await tall(page, dialog.getByRole('button', { name: 'Add a second opening time on Monday' }), 'Add a second opening time');
  expect(add.width).toBeGreaterThanOrEqual(44);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Add closed days' }).click();
  await tall(page, page.getByRole('dialog').locator('label', { hasText: 'All day' }), 'A tick box row');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More' }).click();
  await tall(page, page.getByRole('link', { name: 'Players', exact: true }), 'A club menu link');
});

test('with text enlarged, opening hours and a staff booking still show their times', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/tables`);
  await largeText(page);
  await page.getByRole('button', { name: 'Change hours' }).click();
  await showsItsValue(page, 'Monday opens');
  await showsItsValue(page, 'Monday closes');
  await page.keyboard.press('Escape');
  await fitsScreen(page);

  await page.goto(`/manage/${club}/calendar`);
  await largeText(page);
  await page.getByRole('button', { name: 'New booking' }).click();
  await showsItsValue(page, 'Start');
  await showsItsValue(page, 'Length');
});

test('the desk’s player page calls a table by its kind and number', async ({ page }) => {
  await signIn(page, 'owner');
  const booking = walkIn('table'); booking.tables = [{ id: 'table', number: 4, tierName: 'Normal' }];
  await page.route(`**/api/clubs/${club}/manage/players/*`, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({ json: { ...await (await route.fetch()).json(), upcoming: [booking] } });
  });
  await page.goto(`/manage/${club}/players`);
  await page.getByRole('link', { name: /Pat Player/u }).click();
  await expect(page.getByText(/, Normal Table 4$/u)).toBeVisible();
});

/** Safari shrinks the visual viewport for its keyboard; this stand-in lets a test open and close one. */
const keyboardStandIn = (page: Page) => page.addInitScript(() => {
  const view = new EventTarget() as EventTarget & Record<string, number>;
  Object.assign(view, { width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { get: () => view });
  (window as unknown as { keyboard: (open: boolean) => void }).keyboard = open => { view.height = open ? innerHeight - 330 : innerHeight; view.dispatchEvent(new Event('resize')); };
});

test('the bottom menu gets out of the way while someone types, and comes back', async ({ page }) => {
  // iPhone Safari keeps a bar fixed to the bottom above its keyboard, on top of the form.
  await signIn(page, 'player');
  await page.goto('/account');
  // By its class: a hidden bar has no role to be found by.
  const menu = page.locator('nav.keyboard-away');
  await expect(menu).toBeVisible();
  await page.getByLabel('Phone').focus();
  await expect(menu).toBeHidden();
  // The tap that takes the focus away must land on what was pressed, not on a bar that came back under the finger.
  expect(await menu.evaluate(bar => { (document.activeElement as HTMLElement).blur(); return getComputedStyle(bar).visibility; }), 'the bar waits a moment before it comes back').toBe('hidden');
  await expect(menu).toBeVisible();
  // A tick box opens no keyboard.
  await page.getByLabel('Phone').focus();
  await expect(menu).toBeHidden();
  await page.getByRole('checkbox').first().focus();
  await expect(menu).toBeVisible();
});

test('the map editor keeps a table’s number above an iPhone keyboard', async ({ page }) => {
  await keyboardStandIn(page);
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}/tables`);
  await page.getByRole('button', { name: 'Edit map' }).click();
  const editor = page.getByRole('dialog', { name: /^Map of/ });
  await editor.getByRole('complementary').getByText('Table 2', { exact: true }).click();
  const number = editor.getByLabel('Number', { exact: true });
  await number.focus();
  await page.evaluate(() => (window as unknown as { keyboard: (open: boolean) => void }).keyboard(true));
  const visible = await page.evaluate(() => innerHeight - 330);
  await expect.poll(async () => { const box = (await number.boundingBox())!; return box.y >= 0 && box.y + box.height <= visible; }, { message: 'the box being typed in is above the keyboard' }).toBe(true);
  await page.evaluate(() => (window as unknown as { keyboard: (open: boolean) => void }).keyboard(false));
  await expect.poll(async () => { const box = (await editor.boundingBox())!; return Math.round(box.y + box.height); }).toBe(await page.evaluate(() => innerHeight));
});

test('answering a request leaves the keyboard beside the next one, not at the top of the page', async ({ page }) => {
  await signIn(page, 'owner');
  let answered = false;
  const request = (id: string, days: number): CalendarBooking => {
    const base = walkIn('table'); const at = Date.now() + days * 86_400_000;
    return { ...base, id, kind: 'COACHING', title: '1-1 coaching', startAt: new Date(at).toISOString(), endAt: new Date(at + 3_600_000).toISOString(), coach: { memberId: 'coach', name: 'Chen Coach' },
      places: [{ ...base.places[0]!, id: `${id}-place`, name: 'Pat Player', status: 'REQUESTED', method: 'CREDITS', holdExpiresAt: new Date(Date.now() + 86_400_000).toISOString() }] };
  };
  await page.route(`**/api/clubs/${club}/manage/today`, async route => {
    const today: ClubToday = await (await route.fetch()).json();
    today.requests = answered ? [request('second', 4)] : [request('first', 3), request('second', 4)];
    await route.fulfill({ json: today });
  });
  await page.route(`**/api/clubs/${club}/manage/places/first-place/accept`, async route => { answered = true; await route.fulfill({ json: request('first', 3) }); });
  await page.goto(`/manage/${club}`);
  await page.getByRole('button', { name: 'Accept' }).first().click();
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('main')) && Boolean(document.activeElement?.querySelector('button')))).toBe(true);
});

test('the operator’s privacy case form does not zoom an iPhone and has finger-sized, named controls', async ({ page }) => {
  const at = new Date().toISOString();
  await page.route('**/api/admin/session', route => route.fulfill({ json: { configured: true, authMode: 'named', authenticated: true, operator: { id: 'ops', name: 'An Operator', email: 'ops@example.com' }, sensitiveAccess: true } }));
  await page.route('**/api/admin/overview', route => route.fulfill({ json: { clubs: { DRAFT: 0, PENDING: 0, LIVE: 1, SUSPENDED: 0 }, people: 3, bookingsThisWeek: 0, paidOrdersThisMonth: 0 } }));
  await page.route('**/api/admin/clubs?*', route => route.fulfill({ json: [] }));
  await page.route('**/api/admin/privacy-requests?*', route => route.fulfill({ json: { nextCursor: null, requests: [{ id: 'case', type: 'ACCESS', status: 'RECEIVED', details: 'My bookings since November', correctionFields: null,
    submittedAt: at, acknowledgementDueAt: at, responseDueAt: at, overdue: false, acknowledgedAt: null, identityVerifiedAt: null, delayNoticeAt: null, delayReason: null, estimatedResponseAt: null, decision: null,
    decisionReason: null, completedAt: null, cancelledAt: null, updatedAt: at, legalHold: false, legalHoldReason: null, subject: { name: 'Pat Player', email: 'player@sample.test', emailVerifiedAt: at } }] } }));
  await page.route('**/api/admin/privacy-requests/case/events?*', route => route.fulfill({ json: { events: [], nextCursor: null } }));
  await page.goto('/admin');
  await page.getByText('Privacy requests', { exact: true }).click();
  await page.getByText('Timing and legal hold').click();
  await expect(page.getByLabel('Delay reason')).toBeVisible();
  const wrong = await page.locator('main, [id=operator-content]').first().evaluate(root => {
    const out: string[] = [];
    for (const field of root.querySelectorAll<HTMLElement>('select, textarea, input:not([type=checkbox], [type=radio])')) {
      const name = field.getAttribute('aria-label') || (field as HTMLInputElement).labels?.[0]?.innerText || '';
      if (!name.trim()) out.push(`no name: ${field.getAttribute('name')}`);
      if (parseFloat(getComputedStyle(field).fontSize) < 16) out.push(`${name}: text under 16px`);
      if (field.getBoundingClientRect().height < 43.5) out.push(`${name}: under 44px tall`);
    }
    for (const control of root.querySelectorAll<HTMLElement>('button, summary, label:has(input[type=checkbox])')) {
      const box = control.getBoundingClientRect();
      if (box.width > 0 && box.height < 43.5) out.push(`${control.getAttribute('aria-label') || control.innerText.trim().slice(0, 30)}: ${Math.round(box.height)}px tall`);
    }
    return out;
  });
  expect(wrong).toEqual([]);
  await fitsScreen(page);
});

test('Back asks before it throws away what was typed in a staff booking', async ({ page }) => {
  // On an Android phone Back is one press away, and it leaves the page with the sheet on it.
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}`);
  await page.getByRole('button', { name: 'More' }).click();
  // The menu under More, not the bottom bar it covers.
  await page.getByRole('navigation', { name: 'Club tools' }).getByRole('link', { name: 'Calendar', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
  await page.getByRole('button', { name: 'New booking' }).click();
  const sheet = page.getByRole('dialog', { name: 'New booking' });
  await sheet.getByLabel('Notes for your team').fill('Wants the table by the door');
  await page.goBack();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: /go back|stay|cancel/i }).first().click();
  await expect(page).toHaveURL(/\/calendar/);
  await expect(sheet.getByLabel('Notes for your team')).toHaveValue('Wants the table by the door');
  // An empty sheet has nothing to lose: Back just leaves.
  await sheet.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'New booking' }).click();
  await page.goBack();
  await expect(page).not.toHaveURL(/\/calendar/);
  await expect(ask).toBeHidden();
});
test('Back asks before it throws away a top-up being added', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto(`/manage/${club}`);
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('link', { name: 'Credit top-ups and memberships' }).click();
  await page.getByRole('button', { name: 'Add a top-up' }).click();
  const form = page.getByRole('dialog', { name: 'Add a credit top-up' });
  await form.getByLabel('Name').fill('Ten hours');
  await page.goBack();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await ask.getByRole('button', { name: 'Go back' }).click();
  await expect(form.getByLabel('Name')).toHaveValue('Ten hours');
  // Cancelled, it has nothing left to lose.
  await form.getByRole('button', { name: 'Cancel' }).click();
  await page.goBack();
  await expect(page).not.toHaveURL(/\/top-ups/);
});

