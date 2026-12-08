import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { sampleOwner, signIn } from './fixtures/pages';
import { CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_PRIVACY_NOTICE_VERSION, CURRENT_TERMS_VERSION } from '../src/lib/policies';

/** A new owner creates a club, places its tables, sets a price and publishes it. */
async function signUp(page: Page) {
  const response = await page.request.post('/api/auth/register', { data: {
    name: 'Nadia Owner', email: `nadia.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`, phone: '+65 8123 4567', password: 'courtly-journey', accepted: true,
    termsVersion: CURRENT_TERMS_VERSION, privacyPolicyVersion: CURRENT_PRIVACY_NOTICE_VERSION, policySetHash: CURRENT_LEGAL_POLICY_SET_HASH,
  } });
  expect(response.status(), await response.text()).toBe(201);
}
async function fitsAndReads(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const { violations } = await new AxeBuilder({ page }).exclude('[data-sonner-toaster]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target).join(' ')}`)).toEqual([]);
}

test('a new owner sets up a club and publishes it', async ({ page }) => {
  // Colours fading in would fail a contrast check for no reason.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signUp(page);
  await page.goto('/for-clubs/signup');
  await page.getByLabel('Club name').fill(`Toa Payoh Table Tennis ${Date.now()}`);
  await page.getByLabel('Where do people play?').fill('1 Lorong 1, Singapore 310001');
  await page.getByRole('button', { name: 'Create my club' }).click();

  await expect(page.getByRole('heading', { name: 'Get your club live' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish club' })).toBeDisabled();
  const hint = page.getByRole('tooltip');
  if (await page.evaluate(() => matchMedia('(hover: hover)').matches)) {
    await page.getByLabel('Publish club unavailable').hover();
    await expect(hint).toHaveCSS('opacity', '1');
  }
  await page.getByLabel('Publish club unavailable').focus();
  await expect(hint).toHaveCSS('opacity', '1');
  await expect(page.getByLabel('Publish club unavailable')).toHaveAccessibleDescription('Finish the required setup steps before publishing your club.');
  const earlySlug = /\/manage\/([^/]+)/.exec(page.url())![1];
  expect((await page.request.post(`/api/clubs/${earlySlug}/manage/submit`, { data: {} })).status()).toBe(409);
  await fitsAndReads(page);

  // Prices come first, because every table needs one.
  await page.getByRole('link', { name: /Set table prices/ }).click();
  await page.getByRole('button', { name: 'Set your first price' }).click();
  await page.getByLabel('Price per hour').fill('12');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/\$12 an hour/)).toBeVisible();

  await page.getByRole('button', { name: 'Set opening hours' }).click();
  await page.getByRole('button', { name: 'Save hours' }).click();
  await expect(page.getByText('9 am to 10 pm')).toBeVisible();
  await fitsAndReads(page);

  // The map: lay out six tables and drag the first one.
  await page.getByRole('button', { name: 'Place your tables' }).click();
  await page.getByLabel('How many tables do you have?').fill('6');
  await page.getByRole('button', { name: 'Lay them out' }).click();
  const first = page.getByRole('button', { name: 'Table 1, Normal' });
  await expect(page.getByRole('button', { name: /^Table \d, Normal$/ })).toHaveCount(6);
  await fitsAndReads(page);
  const before = (await first.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 10, before.y + before.height / 2 + 12, { steps: 4 });
  await page.mouse.move(before.x + before.width / 2 + 14, before.y + before.height / 2 + 24, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await first.boundingBox())!.y).toBeGreaterThan(before.y + 8);
  await expect(first).toHaveAttribute('aria-pressed', 'true');

  // The keyboard and the list do the same job.
  const dragged = (await first.boundingBox())!;
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await first.boundingBox())!.x).toBeGreaterThan(dragged.x);
  await page.getByLabel('Number', { exact: true }).fill('3');
  await page.getByLabel('Number', { exact: true }).press('Enter');
  await expect(page.getByLabel('Number', { exact: true })).toHaveValue('3');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByLabel('Number', { exact: true })).toHaveValue('1');

  const tools = page.getByRole('toolbar', { name: 'Map tools' });
  for (const feature of ['Divider', 'Chair', 'Fridge', 'Admin area']) {
    await tools.getByRole('button', { name: feature, exact: true }).click();
  }
  const length = page.getByLabel('Area length');
  const breadth = page.getByLabel('Area breadth');
  const handle = (await page.locator('[data-handle="admin-resize"] circle').last().boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 16, handle.y + handle.height / 2 + 18, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Number(await length.inputValue())).toBeGreaterThan(2.4);
  await expect.poll(async () => Number(await breadth.inputValue())).toBeGreaterThan(1.6);
  await length.fill('3');
  await length.press('Enter');
  await breadth.fill('2');
  await breadth.press('Enter');
  await expect(length).toHaveValue('3');
  await expect(breadth).toHaveValue('2');

  // Leaving asks first; saving then lets go.
  await page.getByRole('button', { name: 'Close the map editor' }).click();
  await expect(page.getByRole('heading', { name: 'Leave without saving?' })).toBeVisible();
  await page.getByRole('button', { name: 'Go back' }).click();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Leave without saving?' })).toBeVisible();
  await page.getByRole('button', { name: 'Go back' }).click();
  await page.getByRole('button', { name: 'Save map' }).click();
  await expect(page.getByText('Map saved')).toBeVisible();
  await page.getByRole('button', { name: 'Close the map editor' }).click();
  await expect(page.getByRole('button', { name: 'Edit map' })).toBeVisible();
  await expect(page.getByText('6 tables').first()).toBeVisible();
  for (const feature of ['Divider', 'Chair', 'Fridge', 'Admin area']) {
    await expect(page.getByRole('img', { name: feature, exact: true })).toBeVisible();
  }

  await expect(page.getByRole('img', { name: 'Admin area', exact: true }).locator('rect')).toHaveAttribute('width', '300');
  await expect(page.getByRole('img', { name: 'Admin area', exact: true }).locator('rect')).toHaveAttribute('height', '200');

  // Change the price before offering a package.
  await page.getByRole('button', { name: 'Edit Normal' }).click();
  await page.getByLabel('Price per hour').fill('14');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/\$14 an hour/)).toBeVisible();
  const slug = /\/manage\/([^/]+)/.exec(page.url())![1];
  // Finish the club page and business details, then follow the package step.
  await page.goto(`/manage/${slug}/settings`);
  await page.getByLabel('About your club').fill('Six friendly tables in the middle of Toa Payoh.');
  await page.getByLabel('WhatsApp number').fill('8123 4567');
  await page.getByRole('button', { name: 'Save club page' }).click();
  await expect(page.getByText('Club page saved')).toBeVisible();
  await page.getByLabel('Legal name').fill('Toa Payoh Table Tennis Pte. Ltd.');
  await page.getByLabel('Email for questions about payments').fill('hello@example.com');
  await page.getByLabel('Business address').fill('1 Lorong 1, Singapore 310001');
  await page.getByText('No', { exact: true }).click();
  await page.getByRole('button', { name: 'Save business details' }).click();
  await expect(page.getByText('Everything needed is ready.')).toBeVisible();
  const packageStep = page.getByRole('link', { name: /Set up credit top-ups/ });
  await expect(packageStep).toContainText('Next step');
  await packageStep.click();
  await page.getByRole('button', { name: 'Add your first top-up' }).click();
  await page.getByLabel('Name').fill('100-credit top-up');
  await page.getByLabel('Price', { exact: true }).fill('80');
  await page.getByLabel('Credits they get').fill('100');
  await expect(page.getByText(/\$80 gives 100 credits/)).toBeVisible();
  await expect(page.getByText('Credits work for any booking at your club.')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Top-up added')).toBeVisible();
  await fitsAndReads(page);
  await page.goto(`/manage/${slug}/settings`);
  await expect(packageStep).toHaveAccessibleName(/Done: Set up credit top-ups/);
  await page.getByRole('button', { name: 'Publish club' }).click();
  await expect(page.getByText('Your club is published.')).toBeVisible();
  await fitsAndReads(page);

  await page.context().clearCookies();
  await page.goto(`/c/${slug}`);
  await expect(page.getByText('Six friendly tables in the middle of Toa Payoh.')).toBeVisible();
  await expect(page.getByText('Only your team can see this page')).toHaveCount(0);
  await fitsAndReads(page);
});

test('changes are not lost by leaving, or by an older window', async ({ page, context }) => {
  await signUp(page);
  const call = async (method: 'post' | 'put' | 'get', path: string, data?: object) => { const response = await page.request[method](`/api${path}`, data ? { data } : {}); expect(response.ok(), await response.text()).toBe(true); return response.json(); };
  const { slug } = await call('post', '/clubs', { name: `Two Windows ${Date.now()}` });
  const base = `/clubs/${slug}/manage`;
  const outlet = await call('post', `${base}/outlets`, { name: 'Main outlet', address: '1 Lorong 1', directions: '', mapsUrl: '', openingHours: [] });
  const tier = await call('post', `${base}/tiers`, { name: 'Normal', description: '', color: '#2f7d5b', hourlyPrice: 1200, peakPrices: [] });
  await call('put', `${base}/outlets/${outlet.id}/map`, { version: outlet.mapVersion, floors: [{ ...outlet.floors[0], tables: [{ number: 1, tierId: tier.id, x: 500, y: 500, rotation: 90 }] }] });

  // On a phone the menu covers the page, so the keyboard must not get behind it.
  // Wait until the page shows either the menu button or the link itself: asking
  // "is the button there?" before the page has drawn it skipped opening the menu.
  const follow = async (name: string) => {
    const menu = page.getByRole('button', { name: 'More' }); const link = page.getByRole('link', { name, exact: true });
    // A phone's bar hides while the keyboard is up; a person closes the keyboard first.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await menu.or(link).first().waitFor();
    // The phone's bar holds the daily tools itself; everything else is behind More.
    if (await link.first().isVisible()) return link.first().click();
    await menu.click();
    await page.getByRole('dialog').getByRole('link', { name, exact: true }).click();
  };
  const asked = page.getByRole('heading', { name: 'Leave without saving?' });
  await page.goto(`/manage/${slug}`);
  if (await page.getByRole('button', { name: 'More' }).isVisible()) {
    await page.getByRole('button', { name: 'More' }).press('Enter');
    await page.getByRole('dialog').getByRole('link', { name: /^Notifications/u }).focus();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('main')))).toBe(false);
    await page.getByRole('link', { name: 'Calendar', exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'More' })).toBeFocused();
  }

  await follow('Club page and rules');
  const about = page.getByLabel('About your club');
  await about.fill('Not saved yet');
  for (const leave of [() => follow('Calendar'), () => page.evaluate(() => window.history.back())]) {
    await leave();
    await expect(asked).toBeVisible();
    await page.getByRole('button', { name: 'Go back' }).click();
    await expect(about).toHaveValue('Not saved yet');
    expect(new URL(page.url()).pathname).toBe(`/manage/${slug}/settings`);
  }
  await page.evaluate(() => window.history.back());
  await page.getByRole('button', { name: 'Leave without saving' }).click();
  await page.waitForURL(`**/manage/${slug}`);

  // Two windows, each changing its own field.
  const other = await context.newPage();
  for (const one of [page, other]) await one.goto(`/manage/${slug}/settings`);
  await about.fill('From the first window');
  await page.getByRole('button', { name: 'Save club page' }).click();
  await expect(page.getByText('Club page saved')).toBeVisible();
  await other.getByLabel('One short line').fill('From the second window');
  await other.getByRole('button', { name: 'Save club page' }).click();
  await expect(other.getByText('Club page saved')).toBeVisible();
  expect(await call('get', `${base}/settings`)).toMatchObject({ description: 'From the first window', tagline: 'From the second window' });

  // Both changing the same field: the later one is told what is saved now, keeps
  // what was typed, and can cancel in favour of what is saved.
  for (const one of [page, other]) await one.goto(`/manage/${slug}/settings`);
  await page.getByLabel('One short line').fill('First');
  await page.getByRole('button', { name: 'Save club page' }).click();
  await expect(page.getByText('Club page saved')).toBeVisible();
  await other.getByLabel('One short line').fill('Second');
  await other.getByRole('button', { name: 'Save club page' }).click();
  const told = other.getByRole('alert').filter({ hasText: 'These settings changed while you had this open' });
  await expect(told).toContainText('One short line: First');
  await expect(other.getByLabel('One short line')).toHaveValue('Second');
  await other.getByRole('button', { name: 'Cancel my change' }).click();
  await expect(told).toBeHidden();
  await expect(other.getByLabel('One short line')).toHaveValue('First');
  expect((await call('get', `${base}/settings`)).tagline).toBe('First');
  await follow('Outlets and tables');
  await expect(asked).toBeHidden();

  // Two windows with the same map: the older one may not write over the newer.
  await other.goto(`/manage/${slug}/tables`);
  for (const one of [page, other]) await one.getByRole('button', { name: 'Edit map' }).click();
  for (const one of [page, page, other]) {
    await one.getByRole('button', { name: 'Table 1, Normal' }).focus();
    await one.keyboard.press('Shift+ArrowRight');
    const answer = one.waitForResponse(response => response.url().endsWith('/map'));
    await one.getByRole('button', { name: 'Save map' }).click();
    expect((await answer).status()).toBe(one === page ? 200 : 409);
    // The map can't be touched until the answer is on screen.
    await expect(one.locator('[inert]')).toHaveCount(0);
  }
  await expect(other.getByRole('alert').filter({ hasText: 'Someone else changed this map.' })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Save map' })).toBeEnabled();
  expect((await call('get', `${base}/outlets`))[0].floors[0].tables[0].x).toBe(700);
});

test('two people editing the same package and hours never undo each other', async ({ page, browser }) => {
  await signUp(page);
  const call = async (who: Page, method: 'post' | 'get', path: string, data?: object) => { const response = await who.request[method](`/api${path}`, data ? { data } : {}); expect(response.ok(), await response.text()).toBe(true); return response.json(); };
  const { slug } = await call(page, 'post', '/clubs', { name: `Two People ${Date.now()}` });
  const base = `/clubs/${slug}/manage`; const everyDay = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, startMinute: 540, endMinute: 1320 }));
  await call(page, 'post', `${base}/outlets`, { name: 'Main outlet', address: '1 Lorong 1', directions: '', mapsUrl: '', openingHours: everyDay });
  await call(page, 'post', `${base}/packages`, { name: 'Ten hours', description: '', category: '', price: 12000, credits: 14400, validityDays: 180, usableFor: [] });
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const other = await context.newPage();
  await signUp(other);
  const { link } = await call(page, 'post', `${base}/invites`, { email: (await call(other, 'get', '/auth/me')).user.email, isCoach: false, permissions: ['CATALOGUE'] });
  await call(other, 'post', `/invites/${new URL(link).pathname.split('/').at(-1)}/accept`, {});
  const saved = async () => (await call(page, 'get', `${base}/packages`))[0];
  const save = (who: Page, name = 'Save') => who.getByRole('button', { name, exact: true }).click();

  for (const one of [page, other]) { await one.goto(`/manage/${slug}/top-ups`); await one.getByRole('button', { name: 'Edit Ten hours' }).click(); }
  await page.getByLabel('Price', { exact: true }).fill('130');
  await save(page);
  await expect(page.getByText('Top-up saved')).toBeVisible();
  // The price changed, so the credits it buys have to be looked at again.
  await other.getByLabel('Credits they get').fill('160');
  await other.getByLabel('Description').fill('For regulars');
  await save(other);
  const refused = other.getByRole('alert').filter({ hasText: 'This credit top-up changed while you had this open' });
  await expect(refused).toContainText('Price: S$130');
  await expect(other.getByLabel('Price', { exact: true })).toHaveValue('130');
  await expect(other.getByLabel('Credits they get')).toHaveValue('160');
  expect(await saved()).toMatchObject({ price: 13000, credits: 14400, description: '' });
  await save(other);
  await expect(other.getByText('Top-up saved')).toBeVisible();
  expect(await saved()).toMatchObject({ price: 13000, credits: 16000, description: 'For regulars' });

  for (const one of [page, other]) { await one.goto(`/manage/${slug}/tables`); await one.getByRole('button', { name: 'Change hours' }).click(); }
  await page.getByLabel('Monday closes').selectOption({ label: '11 pm' });
  await save(page, 'Save hours');
  await expect(page.getByText('Opening hours saved')).toBeVisible();
  await other.getByLabel('Sunday opens').selectOption({ label: '10 am' });
  await save(other, 'Save hours');
  await expect(other.getByRole('alert').filter({ hasText: 'These opening hours changed' })).toContainText('Mon 9 am to 11 pm');
  await expect(other.getByLabel('Sunday opens')).toHaveValue('600');
  // Whoever cancels has the other person's hours in front of them.
  await other.getByRole('button', { name: 'Cancel' }).click();
  await expect(other.getByText('9 am to 11 pm')).toBeVisible();
  await context.close();
});

test('two fingers zoom the map and never turn a table', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium' || !(await page.evaluate(() => navigator.maxTouchPoints > 0)), 'needs real touch events');
  await signUp(page);
  await page.goto('/for-clubs/signup');
  await page.getByLabel('Club name').fill(`Two Fingers ${Date.now()}`);
  await page.getByLabel('Where do people play?').fill('1 Lorong 1');
  await page.getByRole('button', { name: 'Create my club' }).click();
  await page.waitForURL('**/settings');
  const slug = /\/manage\/([^/]+)/.exec(page.url())![1];
  expect((await page.request.post(`/api/clubs/${slug}/manage/tiers`, { data: { name: 'Normal', description: '', color: '#2f7d5b', hourlyPrice: 1200, peakPrices: [] } })).ok()).toBe(true);
  await page.goto(`/manage/${slug}/tables`);
  await page.getByRole('button', { name: 'Place your tables' }).click();
  await page.getByRole('button', { name: 'Lay them out' }).click();
  await page.getByRole('button', { name: 'Save map' }).click();
  await expect(page.getByText('Map saved')).toBeVisible();

  const table = page.getByRole('button', { name: 'Table 1, Normal' });
  const touch = await page.context().newCDPSession(page);
  const fingers = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: number[][]) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x: x!, y: y!, id })) });
  const before = (await table.boundingBox())!; const where = await table.getAttribute('transform');
  const [x, y] = [before.x + before.width / 2, before.y + before.height / 2];
  await fingers('touchStart', [[x, y]]);
  await fingers('touchMove', [[x, y + 12]]);
  await expect(table).not.toHaveAttribute('transform', where!);
  await fingers('touchStart', [[x, y + 12], [x + 45, y]]);
  for (let step = 1; step <= 5; step += 1) await fingers('touchMove', [[x, y + 12], [x + 45 + 10 * step, y]]);
  await fingers('touchEnd', []);
  await expect(table).toHaveAttribute('transform', where!);
  await expect(page.getByRole('button', { name: 'Save map' })).toBeDisabled();
  expect((await table.boundingBox())!.width).toBeGreaterThan(before.width * 1.3);

  await page.getByRole('button', { name: 'Fit' }).click();
  await fingers('touchStart', [[x, y]]);
  for (let step = 1; step <= 5; step += 1) await fingers('touchMove', [[x, y + 6 * step]]);
  await fingers('touchEnd', []);
  await expect(table).not.toHaveAttribute('transform', where!);
  await expect(page.getByRole('button', { name: 'Save map' })).toBeEnabled();
});

test('a suspended club has no self-publish control', async ({ page }) => {
  await signUp(page);
  const created = await page.request.post('/api/clubs', { data: { name: `Hidden Club ${Date.now()}` } });
  const { slug } = await created.json();
  // The API refusal and operator restoration use real suspended rows in backend tests.
  await page.route(`**/api/clubs/${slug}/manage/settings`, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), status: 'SUSPENDED', statusNote: 'Checking a report.' } });
  });
  await page.goto(`/manage/${slug}/settings`);
  await expect(page.getByRole('heading', { name: 'Your club is hidden', exact: true })).toBeVisible();
  await expect(page.getByText('Checking a report.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish club' })).toHaveCount(0);
});

test('a club sets an hourly tier price without a prepaid hours offer', async ({ page }, info) => {
  const root = '/api/clubs/sample-club/manage/coach-tiers';
  const name = `Tier 1 ${info.project.name} ${Date.now()}`;
  await signIn(page, '/manage/sample-club/classes', sampleOwner);
  await expect(page.getByRole('heading', { name: 'Group classes' })).toBeVisible();
  await expect(page.getByRole('region', { name: '1-1 coaching' }).getByRole('heading', { name: 'Coach tiers' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a 1-1 session' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add coach tier' }).click();
  const dialog = page.getByRole('dialog');
  const create = dialog.getByRole('button', { name: 'Create tier' });
  await expect(dialog.getByRole('heading', { name: 'Add coach tier' })).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: /Sell prepaid hours/u })).toHaveCount(0);
  await dialog.getByLabel('Tier name').fill(name);
  await dialog.getByLabel('Price per hour').fill('100');
  await dialog.getByRole('checkbox', { name: /Chen Coach/u }).check();
  await expect(dialog.getByText('1 selected', { exact: true })).toBeVisible();
  await expect(create).toBeInViewport({ ratio: 1 });
  await fitsAndReads(page);
  const result = page.waitForResponse(response => response.url().endsWith(root) && response.request().method() === 'POST');
  await create.click();
  const saved = await result;
  expect(saved.status()).toBe(201);
  const tier = await saved.json();
  try {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    expect(tier).toMatchObject({ name, hourlyPrice: 10_000 });
    expect(tier).not.toHaveProperty('hourBundle');
    expect(tier.memberIds).toHaveLength(1);
  } finally {
    // Leave the sample coach available for other projects and journeys.
    expect((await page.request.put(`${root}/${tier.id}`, {
      data: { was: { name: tier.name, price: tier.price, memberIds: tier.memberIds, hourlyPrice: tier.hourlyPrice }, memberIds: [] },
    })).ok()).toBe(true);
  }
});

test('editing a per-session tier shows a conflicting hourly price and keeps the draft', async ({ page }, info) => {
  const classes = '/manage/sample-club/classes';
  const root = '/api/clubs/sample-club/manage/coach-tiers';
  const legacy = { name: `Per-session tier ${info.project.name} ${Date.now()}`, price: 8000, memberIds: [] };
  await signIn(page, classes, sampleOwner);
  const created = await page.request.post(root, { data: legacy });
  expect(created.status()).toBe(201);
  const tier = await created.json();
  const url = `${root}/${tier.id}`;
  await page.reload();
  await page.getByRole('button', { name: `Edit ${legacy.name}`, exact: true }).click();

  const dialog = page.getByRole('dialog');
  const price = dialog.getByLabel('Price per hour');
  await price.fill('90');
  const otherSave = await page.request.put(url, { data: { was: legacy, hourlyPrice: 8500 } });
  expect(otherSave.status()).toBe(200);

  const change = page.waitForResponse(response => response.url().endsWith(url) && response.request().method() === 'PUT');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const refused = await change;
  // An unset price stays out of `was`, so an API from before 5.26.3 accepts it too; the API reads it as none.
  expect(refused.request().postDataJSON()).toMatchObject({ hourlyPrice: 9000 });
  expect(refused.request().postDataJSON().was.hourlyPrice).toBeUndefined();
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toMatchObject({ code: 'CHANGED_SINCE', latest: { hourlyPrice: 8500 } });
  await expect(dialog.getByText('Saved now', { exact: true })).toBeVisible();
  await expect(dialog.getByText('S$85', { exact: true })).toBeVisible();
  await expect(price).toHaveValue('90');
});
