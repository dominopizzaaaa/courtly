import { expect, test, type Locator, type Page } from '@playwright/test';
import { isPhoneWorkspace, openWorkspaceTool, visibleWorkspaceNavigation, workspaceProfileButton } from './workspace-navigation';

type WorkspaceTab = 'Home' | 'Calendar' | 'Create' | 'Chat' | 'Tools';

function workspaceTab(navigation: Locator, label: WorkspaceTab) {
  return label === 'Chat'
    ? navigation.getByRole('button', { name: /^Chat/ })
    : navigation.getByRole('button', { name: label, exact: true });
}

// Alerts moved out of the tab bar to a bell in the top bar at every width.
const alertsBell = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Alerts/ });

async function openWorkspaceTab(page: Page, label: WorkspaceTab) {
  const navigation = await visibleWorkspaceNavigation(page);
  await workspaceTab(navigation, label).click();
  return navigation;
}

test.beforeEach(async ({ page }) => {
  const demo = await page.request.post('/api/auth/demo', { data: {} });
  expect(demo.ok()).toBeTruthy();
});

test('demo workspace loads, persists, and adapts to the screen', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Your day, in a good place/ })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Today's sessions", { exact: true })).toBeVisible();
  const navigation = await visibleWorkspaceNavigation(page);
  const phone = await isPhoneWorkspace(page);
  if (phone) await expect(navigation.getByRole('button')).toHaveCount(5);
  for (const label of ['Home', 'Calendar', 'Create', 'Chat', ...(phone ? ['Tools' as const] : [])] as const) {
    await expect(workspaceTab(navigation, label)).toBeVisible();
  }
  await expect(workspaceProfileButton(page)).toBeVisible();
  await expect(workspaceTab(navigation, 'Home')).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/\?tab=home$/);
  const workspace = await page.request.get('/api/workspace');
  expect(workspace.ok()).toBeTruthy();
  const data = await workspace.json();
  await expect.poll(() => page.evaluate(() => window.history.state?.workspaceBusinessId)).toBe(data.business.id);
  await expect(page.locator('header .mobile-menu')).toHaveAttribute('aria-label', `Current workspace ${data.business.name}. Open profile`);
  expect(data.locations.length).toBeGreaterThanOrEqual(3);
  expect(data.bookings.length).toBeGreaterThan(0);
  expect(data.business.isDemo).toBe(true);
  await page.screenshot({ path: `.data/screenshots/overview-${testInfo.project.name}.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
  await page.reload();
  await expect(page.getByRole('heading', { name: /Your day, in a good place/ })).toBeVisible();
  const second = await (await page.request.get('/api/workspace')).json();
  expect(second.business.id).toBe(data.business.id);
  expect(errors).toEqual([]);
});

test('every permitted tool is listed at once, without a see-more step', async ({ page }) => {
  const tools = ['Calendar', 'Bookings', 'Availability', 'Students', 'My coaches', 'Classes', 'Locations', 'Rent a court', 'Packages', 'Payments', 'Insights'];
  await page.goto('/?tab=explore');
  await expect(page.getByRole('heading', { name: 'Tools', exact: true })).toBeVisible({ timeout: 45_000 });
  for (const tool of tools) await expect(page.getByRole('button', { name: `Open ${tool}`, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /more tools/ })).toHaveCount(0);

  const navigation = await visibleWorkspaceNavigation(page);
  if (await isPhoneWorkspace(page)) {
    // Calendar is a tab, and Bookings is one tap from Home and from Calendar.
    await workspaceTab(navigation, 'Home').click();
    await page.getByRole('button', { name: 'All bookings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Bookings', exact: true })).toBeVisible();
    await page.getByRole('navigation', { name: 'Schedule' }).getByRole('button', { name: 'Calendar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Your calendar', exact: true })).toBeVisible();
  } else {
    for (const group of ['Schedule', 'People', 'Classes & venues', 'Money & reports']) {
      await expect(navigation.getByRole('group', { name: group, exact: true })).toBeVisible();
    }
    for (const tool of tools) await expect(navigation.getByRole('button', { name: tool, exact: true })).toBeVisible();
  }
});

test('the home agenda names the month of the selected day', async ({ page }) => {
  // Friday 4 December 2026 is in a week that starts on Monday 30 November.
  await page.clock.setFixedTime(new Date('2026-12-04T02:00:00Z'));
  await page.goto('/');
  const agenda = page.getByRole('region', { name: 'Today’s agenda' });
  await expect(agenda.getByText(/^Dec(ember 2026)?$/).filter({ visible: true })).toBeVisible({ timeout: 45_000 });
  await agenda.getByRole('button', { name: /30 Nov/ }).click();
  await expect(agenda.getByText(/^Nov(ember 2026)?$/).filter({ visible: true })).toBeVisible();
});

test('Home prioritizes urgent follow-ups and progressively reveals the rest', async ({ page }) => {
  const item = (id: string, severity: 'urgent' | 'attention' | 'info', title: string, sortAt: string) => ({
    id, category: 'payment', severity, sortAt, title, detail: `${title} detail`,
    entityType: 'participant', entityId: id, destination: { view: 'payments', params: {} },
  });
  await page.route('**/api/operations/inbox*', route => route.fulfill({ json: {
    items: [
      item('info-1', 'info', 'Later payment review', '2026-10-01T08:00:00.000Z'),
      item('attention-1', 'attention', 'Payment needs attention', '2026-10-01T09:00:00.000Z'),
      item('urgent-2', 'urgent', 'Second urgent follow-up', '2026-10-01T11:00:00.000Z'),
      item('urgent-1', 'urgent', 'First urgent follow-up', '2026-10-01T10:00:00.000Z'),
    ],
    nextCursor: null,
    counts: { all: 4, coach: 0, venue: 0, attendance: 0, reschedule: 0, payment: 4, refund: 0, rental: 0 },
  } }));

  await page.goto('/?tab=home');
  await expect(page.getByRole('heading', { name: 'Needs your attention', exact: true })).toBeVisible({ timeout: 45_000 });
  const followUps = page.locator('[aria-labelledby="attention-heading"]');
  await expect(followUps.getByText('First urgent follow-up', { exact: true })).toBeVisible();
  await expect(followUps.getByText('Second urgent follow-up', { exact: true })).toBeVisible();
  await expect(followUps.getByText('Payment needs attention', { exact: true })).toBeVisible();
  await expect(followUps.getByText('Later payment review', { exact: true })).toHaveCount(0);

  const more = followUps.getByRole('button', { name: 'See 1 more follow-up', exact: true });
  await more.focus();
  await more.press('Enter');
  await expect(followUps.getByText('Later payment review', { exact: true })).toBeVisible();
  await expect(followUps.getByRole('button', { name: 'Show less', exact: true })).toBeFocused();
});

test('club can inspect lessons and open booking form', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Your day, in a good place/ })).toBeVisible({ timeout: 45_000 });
  const lesson = page.locator('.lesson-card').first();
  if (await lesson.count()) {
    await lesson.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText(/Booking details/)).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();
  }
  const navigation = await visibleWorkspaceNavigation(page);
  const create = workspaceTab(navigation, 'Create');
  const createBox = await create.boundingBox();
  expect(createBox).not.toBeNull();
  if (await page.getByRole('navigation', { name: 'Mobile navigation' }).isVisible()) {
    expect(createBox!.width).toBeGreaterThanOrEqual(44);
    expect(createBox!.height).toBeGreaterThanOrEqual(44);
  }
  await create.click();
  const createDialog = page.getByRole('dialog', { name: 'Create' });
  await expect(createDialog.getByRole('heading', { name: 'Quick actions', exact: true })).toBeVisible();
  for (const action of ['New booking', 'Students', 'Availability', 'Classes', 'Locations', 'Payments']) {
    await expect(createDialog.getByRole('button', { name: new RegExp(`^${action}\\b`) })).toBeVisible();
  }
  await createDialog.getByRole('button', { name: /^New booking\b/ }).click();
  const bookingDialog = page.getByRole('dialog', { name: 'Add a booking' });
  await expect(bookingDialog.getByRole('heading', { name: 'Add a booking' })).toBeVisible();
  await expect(bookingDialog.getByLabel('Class', { exact: true })).toBeVisible();
  await expect(bookingDialog.getByLabel('Location', { exact: true })).toBeVisible();
  await bookingDialog.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Search workspace' }).click();
  await page.getByRole('textbox', { name: 'Search people, students, and bookings' }).fill('tennis');
  await expect(page.getByRole('dialog').getByRole('button', { name: /Tennis/i }).first()).toBeVisible();
});

test('booking states distinguish coach and venue waits and keep completed lessons terminal', async ({ page }) => {
  const response = await page.request.get('/api/workspace');
  expect(response.ok()).toBeTruthy();
  const workspace = await response.json();
  expect(workspace.bookings.length).toBeGreaterThanOrEqual(3);
  const [coachSource, venueSource, completedSource] = workspace.bookings;
  const bookings = workspace.bookings.map((booking: typeof coachSource) => {
    if (booking.id === coachSource.id) {
      return { ...booking, serviceName: 'Coach response status check', status: 'PENDING', coachAcceptance: 'PENDING' };
    }
    if (booking.id === venueSource.id) {
      return { ...booking, serviceName: 'Venue status check', status: 'PENDING', coachAcceptance: 'ACCEPTED' };
    }
    if (booking.id === completedSource.id) {
      return { ...booking, serviceName: 'Completed status check', status: 'COMPLETED', coachAcceptance: 'NOT_REQUIRED' };
    }
    return booking;
  });
  await page.route('**/api/workspace', route => route.fulfill({ json: { ...workspace, bookings } }));
  await page.route(/\/api\/bookings(?:\?.*)?$/, route => route.fulfill({
    json: { bookings, nextCursor: null },
  }));

  await page.goto('/?tab=explore&view=bookings');
  await expect(page.locator('main').getByRole('heading', { name: 'Bookings', exact: true })).toBeVisible();

  const coachCard = page.locator('main article').filter({ hasText: 'Coach response status check' });
  const venueCard = page.locator('main article').filter({ hasText: 'Venue status check' });
  const completedCard = page.locator('main article').filter({ hasText: 'Completed status check' });
  await expect(coachCard.getByText('Awaiting coach', { exact: true })).toBeVisible();
  await expect(venueCard.getByText('Venue pending', { exact: true })).toBeVisible();
  await expect(completedCard.getByText('Completed', { exact: true })).toBeVisible();

  await completedCard.getByRole('button', { name: /Open booking details/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Completed status check', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Propose a new time', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Cancel class', exact: true })).toHaveCount(0);
});

test('navigation shows every connected management screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Your day, in a good place/ })).toBeVisible({ timeout: 45_000 });

  await openWorkspaceTab(page, 'Calendar');
  await expect(page.getByRole('heading', { name: 'Your calendar', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\?tab=explore&view=calendar$/);
  await expect(page.locator('main')).toBeFocused();
  await page.getByRole('button', { name: 'Search workspace' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Your day, in a good place/ })).toBeVisible();
  await expect(page.locator('main')).toBeFocused();
  await expect(workspaceTab(await visibleWorkspaceNavigation(page), 'Home')).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/\?tab=home$/);
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Your calendar', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\?tab=explore&view=calendar$/);
  await expect(workspaceTab(await visibleWorkspaceNavigation(page), 'Calendar')).toHaveAttribute('aria-current', 'page');

  const destinations = [
    ['calendar', 'Calendar', 'Your calendar'],
    ['bookings', 'Bookings', 'Bookings'],
    ['students', 'Students', 'Students'],
    ['services', 'Classes', 'Classes'],
    ['locations', 'Locations', 'Locations'],
    ['team', 'My coaches', 'My coaches'],
    ['availability', 'Availability', 'Availability'],
    ['packages', 'Packages', 'Package offers'],
    ['payments', 'Payments', 'Payments'],
    ['insights', 'Insights', 'Insights'],
  ] as const;

  for (const [view, label, heading] of destinations) {
    await openWorkspaceTool(page, label);
    await expect(page.locator('main').getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`\\?tab=explore&view=${view}$`));
    const navigation = await visibleWorkspaceNavigation(page);
    const current = !await isPhoneWorkspace(page) ? label : view === 'calendar' || view === 'bookings' ? 'Calendar' : 'Tools';
    await expect(navigation.getByRole('button', { name: current, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('main')).not.toContainText('Something went wrong');
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  }

  await openWorkspaceTab(page, 'Chat');
  await expect(page.locator('main').getByRole('heading', { name: 'Chats', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\?tab=chat$/);
  await expect(workspaceTab(await visibleWorkspaceNavigation(page), 'Chat')).toHaveAttribute('aria-current', 'page');

  await alertsBell(page).click();
  await expect(page.getByRole('heading', { name: 'Alerts', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\?tab=alerts$/);
  await expect(alertsBell(page)).toHaveAttribute('aria-current', 'page');

  await workspaceProfileButton(page).click();
  await expect(page.locator('main').getByText('Club account', { exact: true })).toBeVisible();
  await expect(page.locator('main').getByRole('link', { name: 'Edit username & sports', exact: true })).toHaveAttribute('href', '/account');
  await expect(page).toHaveURL(/\?tab=profile$/);
  await expect(workspaceProfileButton(page)).toHaveAttribute('aria-current', 'page');
  await page.locator('main').getByRole('button', { name: 'Club settings', exact: true }).click();
  await expect(page.locator('main').getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\?tab=profile&view=settings$/);
  await expect(workspaceProfileButton(page)).toHaveAttribute('aria-current', 'page');
});

test('stale workspace history returns to the current workspace home', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Your day, in a good place/ })).toBeVisible({ timeout: 45_000 });
  const workspace = await (await page.request.get('/api/workspace')).json();

  await openWorkspaceTab(page, 'Calendar');
  await expect(page.getByRole('heading', { name: 'Your calendar', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const staleState = { ...(window.history.state || {}), workspaceBusinessId: 'another-business' };
    window.history.replaceState(staleState, '', '/?tab=explore&view=calendar');
    window.dispatchEvent(new PopStateEvent('popstate', { state: staleState }));
  });

  await expect(page.getByRole('heading', { name: /Your day, in a good place/ })).toBeVisible();
  await expect(page).toHaveURL(/\?tab=home$/);
  await expect(page.locator('main')).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.history.state?.workspaceBusinessId)).toBe(workspace.business.id);
});
