import { createHash } from 'node:crypto';
import type { Business, BusinessPaymentAccount, Prisma, User } from '@prisma/client';
import { recordAudit } from '../audit.js';
import type { StripeStatus } from '../contract.js';
import { prisma } from '../db.js';
import { HttpError } from '../http.js';
import { notify, teamWith } from '../notify.js';
import { liveCheckoutBlockReasons, merchantMissingFields, type MerchantBusiness } from './compliance.js';
import type { ConnectProvider, ProviderConnectedAccount } from './provider.js';
import { paymentRuntime, type PaymentRuntime } from './runtime.js';

type Tx = Prisma.TransactionClient;

/** A club's own Stripe account: connecting it, what Stripe thinks of it, and
 * whether players may pay by card. The club is paid directly; Courtly never
 * holds money and takes no fee. */

export type CheckoutAccount = Pick<BusinessPaymentAccount,
  'provider' | 'chargesEnabled' | 'checkoutDisabledAt' | 'deauthorizedAt' | 'settlementCurrency'>;

/** The one definition of "this club's connected account may take a payment". */
export function acceptsOnlinePayments<T extends CheckoutAccount>(
  account: T | null | undefined, currency: string,
): account is T {
  return Boolean(account && account.provider === 'STRIPE' && account.chargesEnabled
    && !account.checkoutDisabledAt && !account.deauthorizedAt && account.settlementCurrency === currency);
}

const REJECTED = /^(?:rejected|listed|platform_paused)/u;
type AccountState = Pick<ProviderConnectedAccount,
  'chargesEnabled' | 'detailsSubmitted' | 'requirementsDue' | 'pendingVerification' | 'disabledReason'>;

/** Stripe's own position, before Courtly's on/off switch is applied. */
export function providerAccountStatus(account: AccountState): 'NEEDS_INFORMATION' | 'UNDER_REVIEW' | 'READY' | 'RESTRICTED' {
  if (account.chargesEnabled) return 'READY';
  // A rejected or platform-paused account cannot be fixed by sending more.
  if (REJECTED.test(account.disabledReason ?? '')) return 'RESTRICTED';
  if (!account.detailsSubmitted || account.requirementsDue.length) return 'NEEDS_INFORMATION';
  if (account.pendingVerification
    || ['under_review', 'requirements.pending_verification'].includes(account.disabledReason ?? '')) return 'UNDER_REVIEW';
  return 'RESTRICTED';
}

const requirementLabels: Array<[RegExp, string]> = [
  [/verification\.|\.document|proof_of/u, 'Proof of identity or a supporting document'],
  [/^external_account/u, 'A bank account for payouts'],
  [/^tos_acceptance/u, 'Agreement to Stripe’s terms'],
  [/^(?:representative|individual|person_|owners|directors|executives)/u, 'Details of the people who run the club'],
  [/^company/u, 'Business registration details'],
  [/^(?:business_type|business_profile)/u, 'Business type, support phone and activity'],
];

/** Plain-language groups; Stripe's page asks for the exact fields. */
export function requirementSummary(codes: readonly string[]) {
  return [...new Set(codes.map(code => requirementLabels.find(([pattern]) => pattern.test(code))?.[1]
    ?? 'Other details Stripe asks for'))];
}

// A connected account's country cannot change, so it is sent only where the
// club's currency identifies it.
const countryByCurrency: Readonly<Record<string, string>> = {
  SGD: 'SG', MYR: 'MY', THB: 'TH', HKD: 'HK', JPY: 'JP', AUD: 'AU', NZD: 'NZ', GBP: 'GB', USD: 'US',
};
export function connectCountry(currency: string) {
  const country = countryByCurrency[currency];
  if (!country) throw new HttpError(409, `Online payments are not available for clubs that charge in ${currency}.`);
  return country;
}

/** The one answer to "may players pay this club by card now?". */
export function onlinePaymentAvailable(
  club: MerchantBusiness & Pick<Business, 'currency' | 'status'> & { paymentAccount: CheckoutAccount | null }, runtime: PaymentRuntime = paymentRuntime,
) {
  return club.status === 'LIVE' && runtime.mode === 'stripe' && runtime.provider.enabled && !liveCheckoutBlockReasons().length
    && acceptsOnlinePayments(club.paymentAccount, club.currency) && !merchantMissingFields(club).length;
}

export function connectState(account: BusinessPaymentAccount | null, currency: string): StripeStatus['state'] {
  if (!account) return 'NOT_CONNECTED';
  if (account.deauthorizedAt) return 'DEAUTHORIZED';
  if (REJECTED.test(account.disabledReason ?? '') && !account.chargesEnabled) return 'DISABLED';
  const status = providerAccountStatus(account);
  if (status === 'READY') return account.settlementCurrency === currency ? 'ACTIVE' : 'RESTRICTED';
  return status === 'RESTRICTED' ? 'RESTRICTED' : 'PENDING';
}

export function stripeStatusJson(club: Business & { paymentAccount: BusinessPaymentAccount | null }, runtime: PaymentRuntime = paymentRuntime): StripeStatus {
  const account = club.paymentAccount;
  const connected = account && !account.deauthorizedAt ? account : null;
  const wrongCurrency = connected?.chargesEnabled && connected.settlementCurrency !== club.currency;
  return {
    platformReady: runtime.mode === 'stripe' && Boolean(runtime.connect?.enabled) && !liveCheckoutBlockReasons().length,
    state: connectState(account, club.currency), switchedOff: Boolean(connected?.checkoutDisabledAt),
    acceptingPayments: onlinePaymentAvailable(club, runtime),
    requirementsDue: [
      ...(wrongCurrency ? [`A Stripe account that uses ${club.currency}. This one uses ${connected.settlementCurrency}`] : []),
      ...requirementSummary(connected?.requirementsDue ?? []),
    ],
    canStartOver: Boolean(connected && !connected.detailsSubmitted && !connected.chargesEnabled),
    missingBusinessDetails: merchantMissingFields(club), testMode: runtime.publishableKey.startsWith('pk_test_'),
  };
}

function lockAccount(tx: Tx, businessId: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-account:${businessId}`}, 0))`;
}

function accountFields(account: ProviderConnectedAccount) {
  const status = providerAccountStatus(account);
  return {
    chargesEnabled: account.chargesEnabled, payoutsEnabled: account.payoutsEnabled,
    detailsSubmitted: account.detailsSubmitted, requirementsDue: account.requirementsDue,
    pendingVerification: account.pendingVerification, disabledReason: account.disabledReason,
    onboardingState: status === 'READY' ? 'ACTIVE' : account.detailsSubmitted ? 'RESTRICTED' : 'PENDING',
    ...(account.currency ? { settlementCurrency: account.currency } : {}),
  };
}

/** Store a reading taken at `observedAt`. Older readings lose, so overlapping
 * webhooks and refreshes cannot put a stale state back. */
export async function applyConnectedAccount(account: ProviderConnectedAccount, observedAt: Date) {
  return prisma.$transaction(async tx => {
    const found = await tx.businessPaymentAccount.findUnique({ where: { providerAccountId: account.id }, select: { businessId: true } });
    if (!found) return null;
    await lockAccount(tx, found.businessId);
    const current = await tx.businessPaymentAccount.findUnique({ where: { providerAccountId: account.id }, include: { business: { select: { slug: true } } } });
    if (!current || current.deauthorizedAt || (current.lastSyncedAt && current.lastSyncedAt > observedAt)) return current;
    const updated = await tx.businessPaymentAccount.update({ where: { id: current.id }, data: { ...accountFields(account), lastSyncedAt: observedAt } });
    if (updated.chargesEnabled !== current.chargesEnabled && !updated.checkoutDisabledAt) {
      await notify(tx, await teamWith(tx, current.businessId, 'MONEY'), {
        type: 'STRIPE_ATTENTION', businessId: current.businessId, href: `/manage/${current.business.slug}/payments`,
        title: updated.chargesEnabled ? 'Stripe approved your account' : 'Online payment is paused',
        body: updated.chargesEnabled
          ? 'Stripe will now accept payments for your club. Open Online payment to check that players can pay.'
          : 'Stripe stopped accepting payments for your club. Open Online payment to see what it needs.',
        email: { key: `stripe-account:${account.id}:${observedAt.toISOString()}`, actionNeeded: !updated.chargesEnabled },
      });
    }
    return updated;
  });
}

export async function syncConnectedAccount(provider: ConnectProvider, accountId: string) {
  // Taken before the request: anything read after this moment is newer.
  const observedAt = new Date();
  return applyConnectedAccount(await provider.retrieveConnectedAccount(accountId), observedAt);
}

/**
 * Create the club's account once, or reuse it, then return a fresh link.
 * Concurrent and retried calls share one Stripe idempotency key, so the
 * provider call needs no open transaction to stay single.
 */
export async function startConnectOnboarding(input: {
  provider: ConnectProvider; club: Business; actor: User; appOrigin: string; startOver?: boolean; email?: string;
}) {
  const { club } = input;
  const prior = await prisma.businessPaymentAccount.findUnique({ where: { businessId: club.id } });
  // Stripe ties an account to the first email typed, with no way back, so a
  // mistyped one would lock the club out. Only an account nobody finished may be
  // replaced, judged by Stripe now and not by our last reading of it.
  let replacing: string | null = null;
  if (input.startOver && prior && !prior.deauthorizedAt) {
    const current = await syncConnectedAccount(input.provider, prior.providerAccountId);
    if (!current || current.detailsSubmitted || current.chargesEnabled) {
      throw new HttpError(409, 'This Stripe account is already set up, so it can’t be replaced here. Continue on Stripe instead.');
    }
    replacing = prior.providerAccountId;
  }
  let accountId = prior && !prior.deauthorizedAt && !replacing ? prior.providerAccountId : null;
  if (!accountId) {
    const country = connectCountry(club.currency);
    const businessUrl = input.appOrigin.startsWith('https://') ? `${input.appOrigin}/c/${club.slug}` : null;
    const details = {
      businessId: club.id, displayName: club.name.slice(0, 100), country, currency: club.currency, contactEmail: input.email ?? null, businessUrl,
    };
    const created = await input.provider.createConnectedAccount({
      ...details,
      // A club that removed Courtly at Stripe needs a new account, hence the
      // previous ID. Stripe refuses a reused key with different details, so
      // the details are part of it.
      idempotencyKey: `courtly:connect:${createHash('sha256').update(JSON.stringify([prior?.providerAccountId ?? null, details])).digest('hex')}`,
    });
    accountId = await prisma.$transaction(async tx => {
      await lockAccount(tx, club.id);
      const current = await tx.businessPaymentAccount.findUnique({ where: { businessId: club.id } });
      if (current && !current.deauthorizedAt && current.providerAccountId !== replacing) return current.providerAccountId;
      const fresh = {
        provider: 'STRIPE', providerAccountId: created.id, settlementCurrency: club.currency,
        onboardingState: 'PENDING', chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false,
        requirementsDue: [], pendingVerification: false, disabledReason: null, checkoutDisabledAt: null, deauthorizedAt: null, lastSyncedAt: null,
      };
      await tx.businessPaymentAccount.upsert({ where: { businessId: club.id }, create: { businessId: club.id, ...fresh }, update: fresh });
      await recordAudit(tx, input.actor, {
        businessId: club.id, action: 'STRIPE_ACCOUNT_CREATED', resourceType: 'BusinessPaymentAccount', resourceId: created.id,
        summary: replacing ? 'Started again with a new Stripe account for online payment' : 'Started connecting a Stripe account for online payment',
      });
      return created.id;
    });
  }
  const back = (outcome: 'return' | 'refresh') => `${input.appOrigin}/manage/${club.slug}/payments?stripe=${outcome}`;
  return input.provider.createOnboardingLink({ accountId, returnUrl: back('return'), refreshUrl: back('refresh') });
}

/** Courtly's own switch. The account stays linked because refunds, disputes
 * and receipts for past payments still depend on it. */
export async function setOnlinePayments(club: Business, actor: User, on: boolean) {
  await prisma.$transaction(async tx => {
    await lockAccount(tx, club.id);
    const account = await tx.businessPaymentAccount.findUnique({ where: { businessId: club.id } });
    if (!account || account.deauthorizedAt) throw new HttpError(409, 'Connect a Stripe account first.');
    if (Boolean(account.checkoutDisabledAt) === !on) return;
    await recordAudit(tx, actor, {
      businessId: club.id, action: on ? 'ONLINE_PAYMENTS_ENABLED' : 'ONLINE_PAYMENTS_DISABLED',
      resourceType: 'BusinessPaymentAccount', resourceId: account.providerAccountId, summary: on ? 'Turned online payment on' : 'Turned online payment off',
    });
    await tx.businessPaymentAccount.update({ where: { id: account.id }, data: { checkoutDisabledAt: on ? null : new Date() } });
  });
}

/** The club removed Courtly from its Stripe account. Nothing is deleted. */
export async function markAccountDeauthorized(providerAccountId: string, at: Date) {
  return prisma.$transaction(async tx => {
    const found = await tx.businessPaymentAccount.findUnique({ where: { providerAccountId }, include: { business: { select: { slug: true } } } });
    if (!found) return;
    await lockAccount(tx, found.businessId);
    const changed = await tx.businessPaymentAccount.updateMany({
      where: { providerAccountId, deauthorizedAt: null },
      data: { deauthorizedAt: at, onboardingState: 'DISABLED', chargesEnabled: false, payoutsEnabled: false, requirementsDue: [], pendingVerification: false, disabledReason: null },
    });
    if (!changed.count) return;
    await notify(tx, await teamWith(tx, found.businessId, 'MONEY'), {
      type: 'STRIPE_ATTENTION', businessId: found.businessId, title: 'Stripe was disconnected',
      body: 'Courtly can no longer take online payments or send refunds through your Stripe account. Refund earlier payments from your Stripe Dashboard.',
      href: `/manage/${found.business.slug}/payments`, email: { key: `stripe-disconnected:${providerAccountId}`, actionNeeded: true, essential: true },
    });
  });
}
