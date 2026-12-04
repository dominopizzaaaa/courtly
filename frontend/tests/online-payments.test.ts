import { describe, expect, it } from 'vitest';
import { paymentAccountView, stripeReturn } from '../src/lib/online-payments';
import type { ClubPaymentAccount } from '../src/lib/types';

const account = (overrides: Partial<ClubPaymentAccount> = {}): ClubPaymentAccount => ({
  mode: 'stripe', status: 'READY', ready: true, testMode: true, canManage: true, currencyMismatch: false,
  missingBusinessDetails: [], requirements: [], account: {
    businessId: 'club', provider: 'STRIPE', onboardingState: 'ACTIVE', chargesEnabled: true, payoutsEnabled: true,
    detailsSubmitted: true, settlementCurrency: 'SGD', lastSyncedAt: null,
  }, ...overrides,
});

describe('online payments card', () => {
  it('offers one clear next step for each status', () => {
    expect(paymentAccountView(account({ status: 'NOT_STARTED', account: null })).actions[0]).toBe('CONNECT');
    expect(paymentAccountView(account({ status: 'NEEDS_INFORMATION' })).actions[0]).toBe('CONTINUE');
    expect(paymentAccountView(account({ status: 'UNDER_REVIEW' })).actions[0]).toBe('CHECK');
    expect(paymentAccountView(account({ status: 'TURNED_OFF' })).actions[0]).toBe('TURN_ON');
    expect(paymentAccountView(account({ status: 'DISCONNECTED' })).actions[0]).toBe('CONNECT');
  });

  it('does not say ready while students still cannot pay', () => {
    expect(paymentAccountView(account()).badge).toBe('Ready');
    expect(paymentAccountView(account({ ready: false, missingBusinessDetails: ['legal business name'] })))
      .toMatchObject({ badge: 'Almost ready', actions: expect.arrayContaining(['SETTINGS']) });
    expect(paymentAccountView(account({
      status: 'RESTRICTED', ready: false, currencyMismatch: true, account: { ...account().account!, settlementCurrency: 'USD' },
    })).detail).toContain('USD');
  });

  it('recognises only a complete return from Stripe', () => {
    expect(stripeReturn('?tab=explore&view=payments&stripe=return&club=c1')).toEqual({ outcome: 'return', businessId: 'c1' });
    expect(stripeReturn('?stripe=refresh&club=c1')).toEqual({ outcome: 'refresh', businessId: 'c1' });
    expect(stripeReturn('?stripe=return')).toBeNull();
    expect(stripeReturn('?stripe=other&club=c1')).toBeNull();
  });
});
