import { createHash } from 'node:crypto';
import type { BusinessPaymentAccount, Prisma } from '@prisma/client';
import { institutionalClubActor, namedStaffActor, recordBusinessAudit } from '../audit.js';
import { prisma } from '../db.js';
import { hasClubPermission, HttpError, type AuthContext } from '../http.js';
import { notifyWorkspace } from '../notifications.js';
import { merchantMissingFields, type MerchantBusiness } from './compliance.js';
import type { ConnectProvider, ProviderConnectedAccount } from './provider.js';

type Tx = Prisma.TransactionClient;

export type ConnectStatus =
  | 'NOT_STARTED'
  | 'NEEDS_INFORMATION'
  | 'UNDER_REVIEW'
  | 'READY'
  | 'RESTRICTED'
  | 'TURNED_OFF'
  | 'DISCONNECTED';

export type CheckoutAccount = Pick<BusinessPaymentAccount,
  'provider' | 'chargesEnabled' | 'checkoutDisabledAt' | 'deauthorizedAt' | 'settlementCurrency'>;

/** The one definition of "this club's connected account may take a payment". */
export function acceptsOnlinePayments<T extends CheckoutAccount>(
  account: T | null | undefined, currency: string,
): account is T {
  return Boolean(account && account.provider === 'STRIPE' && account.chargesEnabled
    && !account.checkoutDisabledAt && !account.deauthorizedAt && account.settlementCurrency === currency);
}

type AccountState = Pick<ProviderConnectedAccount,
  'chargesEnabled' | 'detailsSubmitted' | 'requirementsDue' | 'pendingVerification' | 'disabledReason'>;

/** Stripe's own position, before Courtly's on/off switch is applied. */
export function providerAccountStatus(account: AccountState): 'NEEDS_INFORMATION' | 'UNDER_REVIEW' | 'READY' | 'RESTRICTED' {
  if (account.chargesEnabled) return 'READY';
  // A rejected or platform-paused account cannot be fixed by sending more.
  if (/^(?:rejected|listed|platform_paused)/u.test(account.disabledReason ?? '')) return 'RESTRICTED';
  if (!account.detailsSubmitted || account.requirementsDue.length) return 'NEEDS_INFORMATION';
  if (account.pendingVerification
    || ['under_review', 'requirements.pending_verification'].includes(account.disabledReason ?? '')) return 'UNDER_REVIEW';
  return 'RESTRICTED';
}

export function connectStatus(account: BusinessPaymentAccount | null, currency: string): ConnectStatus {
  if (!account) return 'NOT_STARTED';
  if (account.deauthorizedAt) return 'DISCONNECTED';
  if (account.checkoutDisabledAt) return 'TURNED_OFF';
  const status = providerAccountStatus(account);
  return status === 'READY' && account.settlementCurrency !== currency ? 'RESTRICTED' : status;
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

type ConnectBusiness = MerchantBusiness & {
  slug: string; currency: string; kind: string; isDemo: boolean; legacyReadOnly: boolean;
};

/** Every account route is bound to the club the browser thinks it is managing,
 * so a Stripe return after switching workspace cannot act on another club. */
export function assertManagesPaymentAccount(auth: AuthContext, businessId: string): ConnectBusiness {
  const business = auth.business;
  if (!business || business.id !== businessId || !hasClubPermission(auth, 'SETTINGS_MANAGE')
    || !hasClubPermission(auth, 'PAYMENTS_VIEW')) {
    throw new HttpError(403, 'Select this club with settings and payments permission to continue');
  }
  if (business.isDemo) throw new HttpError(409, 'A demo club cannot connect Stripe');
  return business;
}

function auditActor(auth: AuthContext) {
  return auth.staffAccess ? namedStaffActor(auth.user, auth.staffAccess) : institutionalClubActor(auth.user);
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
    const found = await tx.businessPaymentAccount.findUnique({
      where: { providerAccountId: account.id }, select: { businessId: true },
    });
    if (!found) return null;
    await lockAccount(tx, found.businessId);
    const current = await tx.businessPaymentAccount.findUnique({ where: { providerAccountId: account.id } });
    if (!current || current.deauthorizedAt || (current.lastSyncedAt && current.lastSyncedAt > observedAt)) return current;
    const updated = await tx.businessPaymentAccount.update({
      where: { id: current.id }, data: { ...accountFields(account), lastSyncedAt: observedAt },
    });
    if (updated.chargesEnabled !== current.chargesEnabled && !updated.checkoutDisabledAt) {
      await notifyWorkspace(tx, {
        businessId: current.businessId, instructorId: null, type: 'PAYMENT', actionNeeded: !updated.chargesEnabled,
        title: updated.chargesEnabled ? 'Stripe approved your account' : 'Online payments are paused',
        message: updated.chargesEnabled
          ? 'Stripe will now accept card payments for your club. Open Payments to check that students can pay online.'
          : 'Stripe stopped accepting payments for your club. Open Payments to see what it needs.',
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
  provider: ConnectProvider; auth: AuthContext; businessId: string; appOrigin: string; startOver?: boolean;
}) {
  const business = assertManagesPaymentAccount(input.auth, input.businessId);
  const prior = await prisma.businessPaymentAccount.findUnique({ where: { businessId: business.id } });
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
    const country = connectCountry(business.currency);
    const businessUrl = input.appOrigin.startsWith('https://') ? `${input.appOrigin}/book/${business.slug}` : null;
    const details = {
      businessId: business.id, displayName: business.name.slice(0, 100), country, currency: business.currency, businessUrl,
    };
    const created = await input.provider.createConnectedAccount({
      ...details,
      // A club that removed Courtly at Stripe needs a new account, hence the
      // previous ID. Stripe refuses a reused key with different details, so
      // the details are part of it.
      idempotencyKey: `courtly:connect:${createHash('sha256')
        .update(JSON.stringify([prior?.providerAccountId ?? null, details])).digest('hex')}`,
    });
    accountId = await prisma.$transaction(async tx => {
      await lockAccount(tx, business.id);
      const current = await tx.businessPaymentAccount.findUnique({ where: { businessId: business.id } });
      if (current && !current.deauthorizedAt && current.providerAccountId !== replacing) return current.providerAccountId;
      const fresh = {
        provider: 'STRIPE', providerAccountId: created.id, settlementCurrency: business.currency,
        onboardingState: 'PENDING', chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false,
        requirementsDue: [], pendingVerification: false, disabledReason: null,
        checkoutDisabledAt: null, deauthorizedAt: null, lastSyncedAt: null,
      };
      await tx.businessPaymentAccount.upsert({
        where: { businessId: business.id }, create: { businessId: business.id, ...fresh }, update: fresh,
      });
      await recordBusinessAudit(tx, {
        businessId: business.id, actor: auditActor(input.auth), action: 'STRIPE_ACCOUNT_CREATED',
        resourceType: 'BusinessPaymentAccount', resourceId: created.id,
        summary: replacing
          ? 'Started again with a new Stripe account for online payments'
          : 'Started connecting a Stripe account for online payments',
      });
      return created.id;
    });
  }
  const back = (outcome: 'return' | 'refresh') => {
    const url = new URL('/', input.appOrigin);
    url.search = new URLSearchParams({
      tab: 'explore', view: 'payments', stripe: outcome, club: business.id,
    }).toString();
    return url.toString();
  };
  return input.provider.createOnboardingLink({
    accountId, returnUrl: back('return'), refreshUrl: back('refresh'),
  });
}

/** Courtly's own switch. The account stays linked because refunds, disputes
 * and receipts for past payments still depend on it. */
export async function setOnlinePayments(input: { auth: AuthContext; businessId: string; enabled: boolean }) {
  const business = assertManagesPaymentAccount(input.auth, input.businessId);
  return prisma.$transaction(async tx => {
    await lockAccount(tx, business.id);
    const account = await tx.businessPaymentAccount.findUnique({ where: { businessId: business.id } });
    if (!account || account.deauthorizedAt) throw new HttpError(409, 'Connect a Stripe account first');
    if (Boolean(account.checkoutDisabledAt) === !input.enabled) return account;
    await recordBusinessAudit(tx, {
      businessId: business.id, actor: auditActor(input.auth),
      action: input.enabled ? 'ONLINE_PAYMENTS_ENABLED' : 'ONLINE_PAYMENTS_DISABLED',
      resourceType: 'BusinessPaymentAccount', resourceId: account.providerAccountId,
      summary: input.enabled ? 'Turned online payments on' : 'Turned online payments off',
    });
    return tx.businessPaymentAccount.update({
      where: { id: account.id }, data: { checkoutDisabledAt: input.enabled ? null : new Date() },
    });
  });
}

/** The club removed Courtly from its Stripe account. Nothing is deleted. */
export async function markAccountDeauthorized(providerAccountId: string, at: Date) {
  return prisma.$transaction(async tx => {
    const found = await tx.businessPaymentAccount.findUnique({ where: { providerAccountId }, select: { businessId: true } });
    if (!found) return;
    await lockAccount(tx, found.businessId);
    const changed = await tx.businessPaymentAccount.updateMany({
      where: { providerAccountId, deauthorizedAt: null },
      data: {
        deauthorizedAt: at, onboardingState: 'DISABLED', chargesEnabled: false, payoutsEnabled: false,
        requirementsDue: [], pendingVerification: false, disabledReason: null,
      },
    });
    if (!changed.count) return;
    await notifyWorkspace(tx, {
      businessId: found.businessId, instructorId: null, type: 'PAYMENT', actionNeeded: true,
      title: 'Stripe was disconnected',
      message: 'Courtly can no longer take online payments or send refunds through your Stripe account. Refund earlier payments from your Stripe Dashboard.',
    });
  });
}

export function connectAccountJson(
  account: BusinessPaymentAccount | null, business: MerchantBusiness & { currency: string }, mode: string,
) {
  const missingBusinessDetails = merchantMissingFields(business);
  return {
    mode,
    status: connectStatus(account, business.currency),
    ready: mode === 'stripe' && acceptsOnlinePayments(account, business.currency) && !missingBusinessDetails.length,
    missingBusinessDetails,
    requirements: account && !account.deauthorizedAt ? requirementSummary(account.requirementsDue) : [],
    currencyMismatch: Boolean(account?.chargesEnabled && account.settlementCurrency !== business.currency),
    account: account ? {
      businessId: account.businessId, provider: account.provider, onboardingState: account.onboardingState,
      chargesEnabled: account.chargesEnabled, payoutsEnabled: account.payoutsEnabled,
      detailsSubmitted: account.detailsSubmitted, settlementCurrency: account.settlementCurrency,
      lastSyncedAt: account.lastSyncedAt?.toISOString() ?? null,
    } : null,
  };
}
