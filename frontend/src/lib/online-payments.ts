import type { ClubPaymentAccount, ClubPaymentStatus } from './types';

export const PAYMENT_REFUNDED_MESSAGE =
  'This purchase was no longer available when your payment arrived, so it is being refunded in full to the same card.';

export type PaymentAccountAction = 'CONNECT' | 'CONTINUE' | 'START_OVER' | 'CHECK' | 'DASHBOARD' | 'TURN_OFF' | 'TURN_ON' | 'SETTINGS';
export type PaymentAccountView = {
  badge: string; tone: 'ready' | 'waiting' | 'attention' | 'off'; heading: string; detail: string;
  actions: PaymentAccountAction[];
};

const views: Record<ClubPaymentStatus, PaymentAccountView> = {
  NOT_STARTED: {
    badge: 'Not connected', tone: 'off', heading: 'Let students pay by card',
    detail: 'Connect your club’s own Stripe account. Stripe asks for your business, identity and bank details on its own page; Courtly never sees them.',
    actions: ['CONNECT'],
  },
  NEEDS_INFORMATION: {
    badge: 'Needs information', tone: 'attention', heading: 'Finish setting up Stripe',
    detail: 'Stripe needs more from your club before it can accept payments. You can stop and continue later.',
    actions: ['CONTINUE', 'CHECK'],
  },
  UNDER_REVIEW: {
    badge: 'Under review', tone: 'waiting', heading: 'Stripe is checking your details',
    detail: 'There is nothing to do right now. Students can pay online once Stripe approves your club.',
    actions: ['CHECK', 'DASHBOARD'],
  },
  READY: {
    badge: 'Ready', tone: 'ready', heading: 'Students can pay online',
    detail: 'Students can pay for Classes and packages by card. Court rentals are still paid to you directly.',
    actions: ['DASHBOARD', 'TURN_OFF'],
  },
  RESTRICTED: {
    badge: 'Restricted', tone: 'attention', heading: 'Stripe is not accepting payments for your club',
    detail: 'Open your Stripe Dashboard to see why and what Stripe needs. Students cannot pay online until this is fixed.',
    actions: ['DASHBOARD', 'CHECK'],
  },
  TURNED_OFF: {
    badge: 'Turned off', tone: 'off', heading: 'Online payments are turned off',
    detail: 'Students cannot start new card payments. Your Stripe account is still linked, so past payments, refunds and disputes keep working.',
    actions: ['TURN_ON', 'DASHBOARD'],
  },
  DISCONNECTED: {
    badge: 'Disconnected', tone: 'attention', heading: 'Your Stripe account was disconnected',
    detail: 'Courtly was removed from your Stripe account. Refund earlier payments in your Stripe Dashboard. To take new payments, connect a new account.',
    actions: ['CONNECT', 'DASHBOARD'],
  },
};

/** What the Payments card says. The server decides the status and readiness. */
export function paymentAccountView(account: ClubPaymentAccount): PaymentAccountView {
  const view = views[account.status];
  if (account.currencyMismatch && account.account) {
    return {
      ...view, heading: 'Your currencies do not match',
      detail: `Your Stripe account uses ${account.account.settlementCurrency}, which is not your club’s currency. Change one of them so both match.`,
    };
  }
  if (account.status === 'READY' && account.missingBusinessDetails.length) {
    return {
      ...view, badge: 'Almost ready', tone: 'attention', heading: 'Add your business details',
      detail: 'Stripe is ready. Students must see who they are paying, so add these details before online payment opens.',
      actions: ['SETTINGS', 'DASHBOARD', 'TURN_OFF'],
    };
  }
  if (account.status === 'READY' && account.requirements.length) {
    return {
      ...view, detail: 'Students can pay now, but Stripe will need more from your club soon to keep payments on.',
      actions: ['CONTINUE', 'DASHBOARD', 'TURN_OFF'],
    };
  }
  // Once Stripe has the club's details, the account is kept.
  if (account.status === 'NEEDS_INFORMATION' && account.account && !account.account.detailsSubmitted) {
    return { ...view, actions: [...view.actions, 'START_OVER'] };
  }
  return view;
}

export type StripeReturn = { outcome: 'return' | 'refresh'; businessId: string };

/** Where Stripe sent the browser back, or null when it did not. */
export function stripeReturn(search: string): StripeReturn | null {
  const params = new URLSearchParams(search);
  const outcome = params.get('stripe');
  const businessId = params.get('club');
  return (outcome === 'return' || outcome === 'refresh') && businessId ? { outcome, businessId } : null;
}
