import { describe, expect, it } from 'vitest';
import type { StripeStatus } from '../src/lib/contract';
import { creditUseLabel, usableText } from '../src/lib/credit-use';
import { localPath, orderState, windowText } from '../src/lib/money-text';
import { stripeView } from '../src/lib/stripe-view';

describe('what credits work for', () => {
  it('says it plainly, and nothing when they work for everything', () => {
    expect([creditUseLabel([]), creditUseLabel(['COACHING', 'TABLE', 'CLASS'])]).toEqual([null, null]);
    expect([creditUseLabel(['TABLE']), creditUseLabel(['COACHING', 'CLASS'])]).toEqual(['For tables only', 'For classes and 1-1']);
  });
  it('splits the total only when limited credits make a difference', () => {
    expect(usableText({ balance: 20000, usable: { TABLE: 20000, CLASS: 20000, COACHING: 20000 } })).toBeNull();
    expect(usableText({ balance: 20750, usable: { TABLE: 20000, CLASS: 20750, COACHING: 20750 } })).toBe('200 can be spent on tables, 207.5 on classes and 1-1.');
  });
});

it('reads times and states the way people say them', () => {
  expect(windowText({ weekdays: [5, 1, 2, 4, 3], startMinute: 480, endMinute: 720 })).toBe('Mon to Fri, 8 am to 12 pm');
  expect(windowText({ weekdays: [0, 6], startMinute: 480, endMinute: 1440 })).toBe('Sat, Sun, 8 am to 12 am');
  expect(windowText({ weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 510, endMinute: 1290 })).toBe('Every day, 8:30 am to 9:30 pm');
  expect(orderState({ status: 'PAID', refundedAmount: 0, refundPending: 5 }).label).toBe('Refund on its way');
  expect(orderState({ status: 'PAID', refundedAmount: 5, refundPending: 0 }).label).toBe('Partly refunded');
});

it('only ever goes back to a page inside Courtly', () => {
  expect([null, '//evil.test', '/\\evil.test', 'https://evil.test', '/wallet?x=1'].map(localPath)).toEqual([null, null, null, null, '/wallet?x=1']);
});

it('tells a club what its Stripe state means', () => {
  const base: StripeStatus = { platformReady: true, state: 'ACTIVE', switchedOff: false, acceptingPayments: false, requirementsDue: [], canStartOver: false, missingBusinessDetails: [], testMode: false };
  const heading = (part: Partial<StripeStatus>) => stripeView({ ...base, ...part }).heading;
  expect(heading({ acceptingPayments: true })).toBe('Players can pay online');
  expect(heading({ missingBusinessDetails: ['support email'] })).toBe('Add your business details');
  expect(heading({ switchedOff: true })).toBe('Online payment is turned off');
  expect(heading({ state: 'PENDING' })).toBe('Stripe is checking your details');
  expect(heading({ state: 'PENDING', canStartOver: true })).toBe('Finish setting up Stripe');
});
