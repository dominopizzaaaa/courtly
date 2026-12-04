import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { ClubPaymentAccount } from '../src/lib/types';
import { openWorkspaceTool } from './workspace-navigation';

const base: ClubPaymentAccount = {
  mode: 'stripe', status: 'NOT_STARTED', ready: false, testMode: true, canManage: true, currencyMismatch: false,
  missingBusinessDetails: ['legal business name'], requirements: [], account: null,
};

// Stripe itself is never called: the API's answers are supplied here.
async function openPayments(page: Page, state: { current: ClubPaymentAccount }) {
  await page.route('**/api/payments/account-status?*', route => route.fulfill({ json: state.current }));
  expect((await page.request.post('/api/auth/demo', { data: {} })).ok()).toBeTruthy();
  await page.goto('/?tab=home');
  await page.keyboard.press('Escape');
  await openWorkspaceTool(page, 'Payments');
  return page.getByRole('region', { name: 'Online payments' });
}

test('a club can see what is missing and switch online payments by keyboard', async ({ page }) => {
  const state = { current: base };
  const calls: unknown[] = [];
  await page.route('**/api/payments/account/*', route => {
    const body = route.request().postDataJSON();
    calls.push([new URL(route.request().url()).pathname, body.enabled]);
    if (route.request().url().endsWith('/onboarding')) return route.fulfill({ status: 502, json: { error: 'The payment provider is temporarily unavailable. Please retry.' } });
    state.current = route.request().url().endsWith('/checkout')
      ? { ...state.current, status: body.enabled ? 'READY' : 'TURNED_OFF', ready: body.enabled }
      : { ...base, status: 'READY', ready: true, missingBusinessDetails: [] };
    return route.fulfill({ json: state.current });
  });
  const card = await openPayments(page, state);
  await expect(card).toContainText('Your club. Students pay your Stripe account directly');
  await expect(card).toContainText('Legal business name');
  expect((await new AxeBuilder({ page }).include('section[aria-labelledby="online-payments-heading"]').analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await card.getByRole('button', { name: 'Connect with Stripe' }).focus();
  await page.keyboard.press('Enter');
  await expect(card.getByRole('alert')).toContainText('temporarily unavailable');
  await expect(card.getByRole('button', { name: 'Connect with Stripe' })).toBeEnabled();

  // Coming back from Stripe checks the status once and cleans the address.
  const club = ((await (await page.request.get('/api/workspace')).json()) as { business: { id: string } }).business.id;
  state.current = { ...base, status: 'NEEDS_INFORMATION', requirements: ['A bank account for payouts'] };
  await page.goto(`/?tab=explore&view=payments&stripe=return&club=${club}`);
  await expect(card.getByRole('heading', { name: 'Students can pay online' })).toBeVisible();
  await expect(page).not.toHaveURL(/stripe=/);

  await card.getByRole('button', { name: 'Turn off online payments' }).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Turn off', exact: true }).press('Enter');
  await expect(card.getByRole('heading', { name: 'Online payments are turned off' })).toBeVisible();
  await card.getByRole('button', { name: 'Turn on online payments' }).press('Enter');
  await expect(card.getByText('Ready', { exact: true })).toBeVisible();
  expect(calls).toEqual([
    ['/api/payments/account/onboarding', undefined], ['/api/payments/account/sync', undefined],
    ['/api/payments/account/checkout', false], ['/api/payments/account/checkout', true],
  ]);
});

test('the card explains itself when card payment is off for Courtly', async ({ page }) => {
  const card = await openPayments(page, { current: { ...base, mode: 'disabled' } });
  await expect(card).toContainText('there is nothing to connect');
  await expect(card.getByRole('button')).toHaveCount(0);
});
