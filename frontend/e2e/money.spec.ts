import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { CheckoutReview, CoachPayDetail, Me, OrderDetail, StripeStatus, Wallet } from '../src/lib/contract';

// The seeded sample club. Its logins are printed by `npm run db:seed`.
const CLUB = 'sample-club';
const signIn = async (page: Page, who: 'owner' | 'coach' | 'player') =>
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@sample.test`, password: 'courtly-sample' } })).ok()).toBeTruthy();

async function expectReadable(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations.map(found => `${found.id}: ${found.nodes.map(node => node.target).join(', ')}`)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('staff sell a top-up, add credits and refund; the player sees all of it', async ({ page }, info) => {
  const tag = `${info.project.name} ${Date.now()}`;
  await signIn(page, 'owner');
  const balance = async () => ((await (await page.request.get(`/api/clubs/${CLUB}/manage/players?search=player@sample.test`)).json()) as { items: Array<{ balance: number }> }).items[0]!.balance / 100;
  const before = await balance();
  const shown = (amount: number) => `${new Intl.NumberFormat('en-SG', { maximumFractionDigits: 2 }).format(amount)} credits`;

  await page.goto(`/manage/${CLUB}/players`);
  await page.getByLabel('Search by name, email or phone').fill('nobody at all');
  await expect(page.getByText('No player matches')).toBeVisible();
  await page.getByLabel('Search by name, email or phone').fill('player@sample');
  await page.getByRole('link', { name: /Pat Player/ }).click();
  await expect(page.getByRole('heading', { name: 'Pat Player', level: 1 })).toBeVisible();
  await expectReadable(page);

  await page.getByRole('button', { name: 'Sell credits or a membership' }).press('Enter');
  const sale = page.getByRole('dialog');
  await sale.getByLabel('What').selectOption({ label: '10 + 2 hours, Normal table, S$120' });
  await expect(sale.getByLabel('Amount you were paid')).toHaveValue('120');
  await sale.getByLabel('Amount you were paid').fill('99.50');
  await sale.getByLabel('Note').fill(tag);
  await expectReadable(page);
  await sale.getByRole('button', { name: 'Record S$99.50 paid' }).click();
  await expect(sale).toBeHidden();
  await expect(page.getByText(shown(before + 144), { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add or take credits' }).click();
  const credits = page.getByRole('dialog');
  await credits.getByLabel('How many credits').fill('7.5');
  await credits.getByLabel('Reason').fill(`Prize ${tag}`);
  await credits.getByRole('button', { name: 'Add 7.5 credits' }).click();
  await expect(credits).toBeHidden();
  await expect(page.getByText(`Prize ${tag}. Doesn’t expire`)).toBeVisible();

  await page.goto(`/manage/${CLUB}/orders`);
  await page.getByLabel('Search by player, item or receipt number').fill(tag);
  await expect(page.getByRole('listitem').filter({ hasText: tag })).toHaveCount(1);
  await expectReadable(page);
  await page.getByRole('button', { name: /^Refund 10 \+ 2 hours/ }).click();
  const refund = page.getByRole('dialog');
  await expect(refund).toContainText('Give the money back yourself');
  await expect(refund).toContainText('144 credits they haven’t used are taken back');
  await refund.getByLabel('How much').fill('100');
  await expect(refund.getByText('That is more than is left.')).toBeVisible();
  await refund.getByLabel('How much').fill('99.50');
  await refund.getByLabel('Reason').fill('Changed their mind');
  await refund.getByRole('button', { name: 'Refund S$99.50' }).click();
  await expect(refund).toBeHidden();
  await page.getByText('Refunded', { exact: true }).first().click();
  await expect(page.getByRole('listitem').filter({ hasText: tag })).toContainText('Refunded');

  await signIn(page, 'player');
  await page.goto('/wallet');
  const wallet = page.getByRole('region', { name: 'Bukit Merah Table Tennis' });
  await expect(wallet.getByText(shown(before + 7.5), { exact: true })).toBeVisible();
  await wallet.getByRole('button', { name: /^History/ }).click();
  await expect(wallet.getByText('Taken back after a refund: Credit top-up').first()).toBeVisible();
  await expectReadable(page);
  // Each viewport's run sells and refunds one of its own, on the same database.
  const payment = page.getByRole('link', { name: /^Credit top-up/ }).filter({ hasText: 'S$99.50' }).first();
  await expect(payment).not.toContainText('10 + 2 hours');
  await payment.click();
  await expect(page.getByRole('heading', { name: 'This was refunded' })).toBeVisible();
});

test('a coach sees their own pay and the owner sets separate hourly rates', async ({ page }) => {
  await signIn(page, 'coach');
  await page.goto(`/manage/${CLUB}/my-pay`);
  await expect(page.getByRole('heading', { name: 'My pay' })).toBeVisible();
  await expect(page.getByText('Not paid yet')).toBeVisible();
  await expectReadable(page);
  await expect(page).toHaveURL(new RegExp(`/coaching\\?club=${CLUB}&tab=pay$`, 'u'));
  // Someone who only coaches never sees the club tools: any of its addresses opens Coaching.
  await page.goto(`/manage/${CLUB}/orders`);
  await expect(page).toHaveURL(new RegExp(`/coaching\\?club=${CLUB}$`, 'u'));
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await signIn(page, 'owner');
  await page.goto(`/manage/${CLUB}/coach-pay`);
  await page.getByRole('link', { name: /Chen Coach/ }).click();
  await expect(page.getByRole('heading', { name: 'Chen Coach' })).toBeVisible();
  await expectReadable(page);
  const endpoint = `/api${new URL(page.url()).pathname.replace(`/manage/${CLUB}`, `/clubs/${CLUB}/manage`)}`;
  const initial = (await (await page.request.get(endpoint)).json()) as CoachPayDetail;
  try {
    await page.getByRole('button', { name: 'Edit rates' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit hourly rates' });
    await dialog.getByLabel('1-1 coaching per hour').fill('80.25');
    await dialog.getByLabel('Group classes per hour').fill('70.50');
    await expectReadable(page);
    await dialog.getByRole('button', { name: 'Save rates' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('S$80.25/hr', { exact: true })).toBeVisible();
    await expect(page.getByText('S$70.50/hr', { exact: true })).toBeVisible();
    await page.goto(`/manage/${CLUB}/coach-pay`);
    await expect(page.getByRole('link', { name: /Chen Coach/ })).toContainText('S$80.25/hr');
  } finally {
    expect((await page.request.patch(`${endpoint}/rates`, { data: initial.hourlyRates })).ok()).toBeTruthy();
  }
});

// Stripe is never called: the API's answers are supplied here.
test('a buyer checks, accepts and pays, and every other outcome is explained', async ({ page }) => {
  await signIn(page, 'player');
  const order: OrderDetail = {
    id: 'ord_1', kind: 'PLACE', status: 'PENDING', method: 'CARD', description: 'Normal Table 4', amount: 1200, refundedAmount: 0, refundPending: 0, currency: 'SGD',
    club: { slug: CLUB, name: 'Bukit Merah Table Tennis', live: true }, paidAt: null, createdAt: new Date().toISOString(), receiptId: null, placeId: 'place_1', place: { kind: 'TABLE', status: 'AWAITING_PAYMENT', cancelledBy: null, lateCancel: false, creditsReturned: 0 }, payBefore: new Date(Date.now() + 25 * 60_000).toISOString(), item: null, saleChange: null,
  };
  const review: CheckoutReview = {
    reviewHash: 'a'.repeat(64), amount: 1200, currency: 'SGD', termsVersion: '2026-12-04', packageTermsVersion: null,
    merchant: { name: 'Bukit Merah Table Tennis', legalName: 'Bukit Merah Table Tennis Pte. Ltd.', registrationNumber: '202600001A', supportEmail: 'hello@sample.test', supportAddress: '1 Sample Road', gstRegistrationNumber: null, pricesIncludeGst: false },
    item: { name: 'Normal Table 4', details: ['Fri 4 Dec, 7:30 pm to 8:30 pm'] }, cancellation: { summary: 'Cancel by Tue 1 Dec and your $12 becomes credits.', version: '2026-12-04' },
  };
  let current = order;
  const sent: unknown[] = [];
  const answers: Array<() => { status?: number; json: unknown }> = [
    () => ({ status: 409, json: { error: 'Something about this purchase changed. Please check it again before you pay.', code: 'CHECKOUT_REVIEW_CHANGED' } }),
    () => ({ status: 409, json: { error: 'Your payment is still being processed.', code: 'PAYMENT_PROCESSING' } }),
  ];
  await page.route('**/api/me/orders/ord_1', route => route.fulfill({ json: current }));
  await page.route('**/api/me/orders/ord_1/checkout', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: review });
    sent.push(route.request().postDataJSON());
    return route.fulfill(answers.shift()!());
  });
  await page.route('**/api/me/orders/ord_1/checkout/refresh', route => { current = { ...order, status: 'PAID', paidAt: new Date().toISOString(), payBefore: null }; return route.fulfill({ json: current }); });

  await page.goto('/orders/ord_1?next=/wallet');
  await expect(page.getByText('Bukit Merah Table Tennis Pte. Ltd.')).toBeVisible();
  await expect(page.getByRole('timer')).toContainText('left');
  const go = page.getByRole('button', { name: 'Continue to payment' });
  await expect(go).toBeDisabled();
  await expectReadable(page);
  await page.getByRole('checkbox').check();
  await go.click();
  await expect(page.getByRole('alert').filter({ hasText: 'changed' })).toBeVisible();
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await page.getByRole('checkbox').check();
  await go.click();
  await expect(page.getByRole('heading', { name: 'You’re booked' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Continue booking' })).toHaveAttribute('href', '/wallet');
  await expectReadable(page);
  // Both tries name the same attempt, so a retry can never charge twice.
  expect(new Set(sent.map(body => (body as { idempotencyKey: string }).idempotencyKey)).size).toBe(1);

  current = { ...order, status: 'PAID', refundPending: 1200, payBefore: null };
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your money is coming back' })).toBeVisible();
  current = { ...order, payBefore: new Date(Date.now() - 1000).toISOString() };
  await page.unroute('**/api/me/orders/ord_1/checkout/refresh');
  await page.route('**/api/me/orders/ord_1/checkout/refresh', route => route.fulfill({ json: current }));
  await page.reload();
  await expect(page.getByText('The time to pay ran out')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Book again' })).toHaveAttribute('href', `/c/${CLUB}/tables`);
  // Paid, and cancelled since: the page must not tell anyone to turn up.
  current = { ...order, status: 'PAID', payBefore: null, place: { ...order.place!, status: 'CANCELLED', cancelledBy: 'PLAYER', creditsReturned: 1200 } };
  await page.reload();
  await expect(page.getByRole('heading', { name: 'This booking was cancelled' })).toBeVisible();
  await expect(page.getByText('12 credits came back to your balance.')).toBeVisible();
  await expect(page.getByText('You’re booked')).toHaveCount(0);
  // Only paths inside Courtly are ever offered as the way back.
  current = { ...order, status: 'PAID', payBefore: null };
  await page.goto('/orders/ord_1?next=//elsewhere.test');
  await expect(page.getByRole('link', { name: 'See your booking' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Continue booking' })).toHaveCount(0);
});

test('a tab that pays what another tab has paid already shows that it is booked', async ({ page }) => {
  await signIn(page, 'player');
  // Stripe's script, as small as the form needs, with a payment that is refused.
  await page.route('https://js.stripe.com/**', route => route.fulfill({ contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' }, body: `
    window.Stripe = () => { const part = () => { const on = {}; const it = { on: (name, run) => { on[name] = run; return it; }, off: () => it, mount: () => setTimeout(() => on.ready?.(it), 20), destroy() {}, unmount() {}, update() {} }; return it; };
      return { elements: () => { const made = part(); return { create: () => made, getElement: () => made, submit: async () => ({}), update() {}, on() {}, fetchUpdates: async () => ({}) }; },
        createToken() {}, createPaymentMethod() {}, confirmCardPayment() {}, _registerWrapper() {}, registerAppInfo() {}, confirmPayment: async () => ({ error: { message: 'This payment has already succeeded.' } }) }; };
    window.Stripe.version = 'dahlia';` }));
  const order: OrderDetail = {
    id: 'ord_2', kind: 'PLACE', status: 'PENDING', method: 'CARD', description: 'Normal Table 4', amount: 1200, refundedAmount: 0, refundPending: 0, currency: 'SGD', club: { slug: CLUB, name: 'Bukit Merah Table Tennis', live: true },
    paidAt: null, createdAt: new Date().toISOString(), receiptId: null, placeId: 'place_2', payBefore: new Date(Date.now() + 10 * 60_000).toISOString(), place: { kind: 'TABLE', status: 'AWAITING_PAYMENT', cancelledBy: null, lateCancel: false, creditsReturned: 0 }, item: null, saleChange: null,
  };
  let paid = false;
  await page.route('**/api/me/orders/ord_2', route => route.fulfill({ json: order }));
  await page.route('**/api/me/orders/ord_2/checkout', route => route.fulfill({ json: route.request().method() === 'GET' ? {
    reviewHash: 'b'.repeat(64), amount: 1200, currency: 'SGD', termsVersion: '2026-12-04', packageTermsVersion: null, item: { name: 'Normal Table 4', details: [] }, cancellation: { summary: 'x', version: '2026-12-04' },
    merchant: { name: 'Bukit Merah', legalName: 'Bukit Merah', registrationNumber: null, supportEmail: 'hello@sample.test', supportAddress: '1 Sample Road', gstRegistrationNumber: null, pricesIncludeGst: false },
  } satisfies CheckoutReview : { intentId: 'in_2', status: 'REQUIRES_PAYMENT', clientSecret: 'pi_2_secret_2', publishableKey: 'pk_test_e2e', stripeAccountId: 'acct_2' } }));
  await page.route('**/api/me/orders/ord_2/checkout/refresh', route => route.fulfill({ json: paid ? { ...order, status: 'PAID', paidAt: new Date().toISOString(), payBefore: null, place: { ...order.place!, status: 'CONFIRMED' } } : order }));
  await page.goto('/orders/ord_2');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('button', { name: 'Pay S$12' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'already succeeded' })).toBeVisible();
  paid = true;
  await page.getByRole('button', { name: 'Pay S$12' }).click();
  await expect(page.getByRole('heading', { name: 'You’re booked' })).toBeVisible();
});

test('the owner connects Stripe, sees what is missing and switches payments', async ({ page }) => {
  await signIn(page, 'owner');
  let status: StripeStatus = { platformReady: true, state: 'NOT_CONNECTED', switchedOff: false, acceptingPayments: false, requirementsDue: [], canStartOver: false, missingBusinessDetails: ['support email'], testMode: true };
  const calls: unknown[] = [];
  await page.route(`**/api/clubs/${CLUB}/manage/stripe**`, route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('refresh')) status = { ...status, state: 'PENDING', canStartOver: true, requirementsDue: ['A bank account for payouts'] };
    if (route.request().method() === 'POST') calls.push([url.pathname.split('/').at(-1), route.request().postDataJSON()]);
    if (url.pathname.endsWith('/connect')) return route.fulfill({ status: 502, json: { error: 'Stripe isn’t answering right now. Please try again in a minute.' } });
    if (url.pathname.endsWith('/switch')) { const { on } = route.request().postDataJSON() as { on: boolean }; status = { ...status, switchedOff: !on, acceptingPayments: on }; }
    return route.fulfill({ json: status });
  });
  await page.goto(`/manage/${CLUB}/payments`);
  await expect(page.getByText('Support email')).toBeVisible();
  await expectReadable(page);
  await page.getByRole('button', { name: 'Connect with Stripe' }).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Go to Stripe' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('isn’t answering');

  await page.goto(`/manage/${CLUB}/payments?stripe=return`);
  await expect(page.getByRole('heading', { name: 'Finish setting up Stripe' })).toBeVisible();
  await expect(page.getByText('A bank account for payouts')).toBeVisible();
  await expect(page).not.toHaveURL(/stripe=/);
  await expect(page.getByRole('button', { name: 'Start over with another email' })).toBeVisible();

  status = { ...status, state: 'ACTIVE', acceptingPayments: true, canStartOver: false, requirementsDue: [], missingBusinessDetails: [] };
  await page.reload();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByRole('heading', { name: 'Online payment is turned off' })).toBeVisible();
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByRole('heading', { name: 'Players can pay online' })).toBeVisible();
  expect(calls).toEqual([['connect', { email: 'owner@sample.test' }], ['switch', { on: false }], ['switch', { on: true }]]);
});

test('a signed-out visitor signs in first and the wallet says when there is nothing', async ({ page }) => {
  await page.goto('/wallet');
  await expect(page).toHaveURL(/\/login\?next=%2Fwallet/);
  await signIn(page, 'player');
  await page.route('**/api/me/wallets', route => route.fulfill({ json: [] satisfies Wallet[] }));
  await page.goto('/wallet');
  await expect(page.getByText('No credits yet')).toBeVisible();
});

test('the club credit balance stays in the header as a player navigates', async ({ page }) => {
  const me: Me = {
    user: { id: 'balance-player', name: 'Pat Player', email: 'player@sample.test', phone: '', emailVerified: true },
    clubs: [], unreadNotifications: 0,
  };
  let balance = 7250;
  let signedIn = false;
  let walletReads = 0;
  await page.route('**/api/auth/me', route => signedIn
    ? route.fulfill({ json: me })
    : route.fulfill({ status: 401, json: { code: 'SIGNED_OUT', error: 'Sign in to continue.' } }));
  // The club page also asks whether this person asked to coach there.
  await page.route(`**/api/clubs/${CLUB}/coach-request`, route => route.fulfill({ json: null }));
  await page.route(`**/api/clubs/${CLUB}/wallet`, route => {
    walletReads++;
    return route.fulfill({ json: {
      club: { slug: CLUB, name: 'Bukit Merah Table Tennis', logoUrl: null, live: true },
      balance, usable: { TABLE: balance, CLASS: balance, COACHING: balance }, lots: [], passes: [],
    } satisfies Wallet });
  });

  const home = `/c/${CLUB}`;
  const header = page.getByRole('banner');
  await page.goto(home);
  await expect(header.getByRole('link', { name: 'Sign in' })).toBeVisible();
  expect(walletReads).toBe(0);

  signedIn = true;
  await page.reload();
  const readout = header.getByRole('link', { name: /^72\.5 credits at Bukit Merah Table Tennis/ });
  await expect(readout).toBeVisible();
  await expect(readout).toHaveAttribute('href', '/wallet');
  const clubMenu = page.getByRole('navigation', { name: 'Bukit Merah Table Tennis' });
  await clubMenu.getByRole('link', { name: 'Pricing', exact: true }).click();
  await expect(page).toHaveURL(`${home}/pricing`);
  await expect(readout).toBeVisible();

  balance = 0;
  await clubMenu.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(header.getByRole('link', { name: /^0 credits at Bukit Merah Table Tennis/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

// Owner decisions of 2026-12-07. The API's answers are supplied here.
test('an open purchase whose price changed says so and offers the new price', async ({ page }) => {
  await signIn(page, 'player');
  const old: OrderDetail = {
    id: 'ord_old', kind: 'PACKAGE', status: 'PENDING', method: 'CARD', description: '10 hours', amount: 12000, refundedAmount: 0, refundPending: 0, currency: 'SGD',
    club: { slug: CLUB, name: 'Bukit Merah Table Tennis', live: true }, paidAt: null, createdAt: new Date().toISOString(), receiptId: null, placeId: null, place: null, payBefore: null,
    item: { kind: 'PACKAGE', packageId: 'pack_1' }, saleChange: 'PRICE_CHANGED',
  };
  const asked: unknown[] = [];
  await page.route('**/api/me/orders/ord_old', route => route.fulfill({ json: old }));
  await page.route('**/api/me/orders/ord_old/checkout', route => route.fulfill({ status: 409, json: { error: 'The price changed. Refresh to see the new price.', code: 'PRICE_CHANGED' } }));
  await page.route('**/api/me/orders/ord_new', route => route.fulfill({ json: { ...old, id: 'ord_new', amount: 13000, saleChange: null } }));
  await page.route('**/api/me/orders/ord_new/checkout', route => route.fulfill({ status: 409, json: { error: 'Not needed here.' } }));
  await page.route(`**/api/clubs/${CLUB}/orders`, route => { asked.push(route.request().postDataJSON()); return route.fulfill({ status: 201, json: { ...old, id: 'ord_new', amount: 13000, saleChange: null } }); });

  await page.goto('/orders/ord_old');
  await expect(page.getByText('The price changed', { exact: true })).toBeVisible();
  await expect(page.getByText('You haven’t been charged.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to payment' })).toHaveCount(0);
  await expectReadable(page);
  await page.getByRole('button', { name: 'See the new price' }).click();
  await expect(page).toHaveURL(/\/orders\/ord_new$/u);
  expect(asked).toEqual([{ item: { kind: 'PACKAGE', packageId: 'pack_1' } }]);
});

test('a membership bought ahead can be started today after a confirm step', async ({ page }) => {
  await signIn(page, 'player');
  const day = 86_400_000;
  const at = (days: number) => new Date(Date.now() + days * day).toISOString();
  const wallet = (started: boolean): Wallet => ({
    club: { slug: CLUB, name: 'Bukit Merah Table Tennis', logoUrl: null, live: true }, balance: 0, usable: { TABLE: 0, CLASS: 0, COACHING: 0 }, lots: [],
    passes: [{ id: 'pass_next', name: 'Off-peak month', startsAt: at(started ? 0 : 20), endsAt: at(started ? 30 : 50), windows: [], tierIds: [], maxBookingsPerDay: null, startToday: started ? null : { endsAt: at(30) } }],
  });
  let started = false;
  await page.route('**/api/me/wallets', route => route.fulfill({ json: [wallet(started)] }));
  await page.route(`**/api/clubs/${CLUB}/passes/pass_next/start`, route => { started = true; return route.fulfill({ json: wallet(true) }); });

  await page.goto('/wallet');
  await expect(page.getByText(/^Starts /u)).toBeVisible();
  await page.getByRole('button', { name: /Start it today/u }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Start Off-peak month today?' })).toBeVisible();
  await expect(dialog).toContainText('It lasts just as long');
  await expectReadable(page);
  await dialog.getByRole('button', { name: 'Start it today' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/^Until /u)).toBeVisible();
  await expect(page.getByRole('button', { name: /Start it today/u })).toHaveCount(0);
});

test('starting a membership today asks whether the ones waiting behind it follow', async ({ page }) => {
  await signIn(page, 'player');
  const day = 86_400_000;
  const at = (days: number) => new Date(Date.now() + days * day).toISOString();
  const pass = (id: string, from: number, startToday: Wallet['passes'][number]['startToday'] = null) =>
    ({ id, name: 'Off-peak month', startsAt: at(from), endsAt: at(from + 30), windows: [], tierIds: [], maxBookingsPerDay: null, startToday });
  const wallet = (passes: Wallet['passes']): Wallet => ({
    club: { slug: CLUB, name: 'Bukit Merah Table Tennis', logoUrl: null, live: true }, balance: 0, usable: { TABLE: 0, CLASS: 0, COACHING: 0 }, lots: [], passes,
  });
  const waiting = wallet([pass('pass_next', 20, { endsAt: at(30), later: { count: 1, nextStartsAt: at(50), broughtEndsAt: at(60) } }), pass('pass_last', 50)]);
  const brought = wallet([pass('pass_next', 0), pass('pass_last', 30)]);
  const sent: unknown[] = [];
  await page.route('**/api/me/wallets', route => route.fulfill({ json: [sent.length ? brought : waiting] }));
  await page.route(`**/api/clubs/${CLUB}/passes/pass_next/start`, route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: brought }); });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/wallet');
  await page.getByRole('button', { name: /Start it today/u }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('group', { name: 'You have one more of this membership after it' })).toBeVisible();
  // Nothing behind it moves unless the holder picks that.
  const only = dialog.getByRole('radio', { name: /Start only this one today/u });
  const both = dialog.getByRole('radio', { name: /bring my next one forward too/u });
  await expect(only).toBeChecked();
  await expect(dialog).toContainText('Your next one still starts on');
  await expect(dialog).toContainText('you are covered without a gap until');
  await expectReadable(page);
  // By keyboard: the arrow keys move between the two choices.
  await only.focus();
  await page.keyboard.press('ArrowDown');
  await expect(both).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Start it today' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([{ bringLater: true }]);
  await expect(page.getByRole('button', { name: /Start it today/u })).toHaveCount(0);
});

