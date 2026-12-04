import { createHash, createHmac } from 'node:crypto';
import type { Business } from '@prisma/client';
import { z } from 'zod';
import { config, production } from '../config.js';
import type { CheckoutReview } from '../contract.js';
import { HttpError } from '../http.js';
import { assertLegalAcceptanceEnabled } from '../legal-policy-gate.js';
import { legalAcceptanceEnabled } from '../legal-policy.js';

export const CHECKOUT_POLICY_VERSION = '2026-12-04.2' as const;
export const PAYMENT_COMMERCIAL_APPROVAL_VERSION = CHECKOUT_POLICY_VERSION;

export const CHECKOUT_POLICIES = Object.freeze({
  terms: {
    kind: 'TERMS' as const, label: 'Terms of Service', version: CHECKOUT_POLICY_VERSION,
    hash: 'c712a1b7f58905b5793546e46503b8e2bf1e9412063c3ca81058c46627222484',
    path: '/legal/terms',
  },
  cancellationRefunds: {
    kind: 'CANCELLATION_REFUNDS' as const, label: 'Cancellation & Refund Policy',
    version: CHECKOUT_POLICY_VERSION,
    hash: '1b4aa8bd77967b3f4a6e20afa2c2f22620adbcb938c0180331572b3d08de8ca7',
    path: '/legal/cancellation-refunds',
  },
  packageTerms: {
    kind: 'PACKAGE_TERMS' as const, label: 'Package & Membership Terms', version: CHECKOUT_POLICY_VERSION,
    hash: '3b1339667a8e258a638e62be815eabe647f5759795ef3a76b42f7e4d0e26feb5',
    path: '/legal/package-terms',
  },
});

export const checkoutAcceptanceSchema = z.object({
  accepted: z.literal(true),
  reviewHash: z.string().regex(/^[a-f0-9]{64}$/u),
  termsVersion: z.string().max(40),
  cancellationPolicyVersion: z.string().max(40),
  packageTermsVersion: z.string().max(40).nullable(),
}).strict();
export type CheckoutAcceptance = z.infer<typeof checkoutAcceptanceSchema>;

export type MerchantBusiness = Pick<Business, 'id' | 'name' | 'legalName' | 'registrationNumber' | 'supportEmail' | 'supportAddress'
  | 'gstRegistrationStatus' | 'gstRegistrationNumber' | 'pricesIncludeGst'>;

/**
 * Exactly what the buyer was shown and accepted, kept with the payment attempt
 * and copied to the receipt. The browser gets publicReview(); the rest is
 * evidence of who bought, under which documents.
 */
export type AcceptedReview = CheckoutReview & {
  kind: 'PACKAGE' | 'PASS' | 'PLACE';
  merchant: CheckoutReview['merchant'] & { businessId: string; gstRegistrationStatus: string };
  purchaser: { name: string; email: string };
  platform: { name: 'Courtly'; role: string };
  policies: Array<(typeof CHECKOUT_POLICIES)[keyof typeof CHECKOUT_POLICIES]>;
};

const PLATFORM_ROLE = 'Courtly provides the booking platform and uses that club’s configured connected-account payment route. The club sells and delivers the activity and is responsible for refunds and taxes; Courtly is not a party to the sale.';

/** Business details a club must still declare before any online checkout. */
export function merchantMissingFields(business: MerchantBusiness) {
  const missing: string[] = [];
  if (!business.legalName.trim()) missing.push('legal business name');
  if (!business.supportEmail.trim()) missing.push('support email');
  if (!business.supportAddress.trim()) missing.push('business/support address');
  if (!['REGISTERED', 'NOT_REGISTERED'].includes(business.gstRegistrationStatus)) missing.push('GST registration status');
  if (business.gstRegistrationStatus === 'REGISTERED') {
    if (!business.gstRegistrationNumber?.trim()) missing.push('GST registration number');
    if (business.pricesIncludeGst !== true) missing.push('GST-inclusive displayed prices');
  }
  return missing;
}

const merchantReview = (business: MerchantBusiness): AcceptedReview['merchant'] => ({
  name: business.name, legalName: business.legalName, registrationNumber: business.registrationNumber,
  supportEmail: business.supportEmail, supportAddress: business.supportAddress,
  gstRegistrationNumber: business.gstRegistrationStatus === 'REGISTERED' ? business.gstRegistrationNumber : null,
  pricesIncludeGst: business.pricesIncludeGst, businessId: business.id, gstRegistrationStatus: business.gstRegistrationStatus,
});

export function sealReview(input: {
  kind: AcceptedReview['kind']; business: MerchantBusiness; purchaser: AcceptedReview['purchaser'];
  item: CheckoutReview['item']; amount: number; currency: string; cancellationSummary: string;
}): AcceptedReview {
  // A membership is prepaid access, so the same terms as a package apply.
  const prepaid = input.kind !== 'PLACE';
  const body: Omit<AcceptedReview, 'reviewHash'> = {
    kind: input.kind, amount: input.amount, currency: input.currency, merchant: merchantReview(input.business),
    purchaser: input.purchaser, item: input.item, platform: { name: 'Courtly', role: PLATFORM_ROLE },
    cancellation: { summary: input.cancellationSummary, version: CHECKOUT_POLICIES.cancellationRefunds.version },
    termsVersion: CHECKOUT_POLICIES.terms.version, packageTermsVersion: prepaid ? CHECKOUT_POLICIES.packageTerms.version : null,
    policies: [CHECKOUT_POLICIES.terms, CHECKOUT_POLICIES.cancellationRefunds, ...(prepaid ? [CHECKOUT_POLICIES.packageTerms] : [])],
  };
  return { reviewHash: createHash('sha256').update(JSON.stringify(body)).digest('hex'), ...body };
}

export function publicReview(review: AcceptedReview): CheckoutReview {
  const { businessId: _id, gstRegistrationStatus: _gst, ...merchant } = review.merchant;
  return {
    reviewHash: review.reviewHash, amount: review.amount, currency: review.currency, merchant, item: review.item,
    cancellation: review.cancellation, termsVersion: review.termsVersion, packageTermsVersion: review.packageTermsVersion,
  };
}

const reviewChanged = () => new HttpError(409, 'Something about this purchase changed. Please check it again before you pay.', { code: 'CHECKOUT_REVIEW_CHANGED' });

export function assertCheckoutAcceptance(review: AcceptedReview, acceptance: CheckoutAcceptance) {
  assertLegalAcceptanceEnabled();
  if (acceptance.reviewHash !== review.reviewHash || acceptance.termsVersion !== review.termsVersion
    || acceptance.cancellationPolicyVersion !== review.cancellation.version
    || acceptance.packageTermsVersion !== review.packageTermsVersion) throw reviewChanged();
}

export function paymentCommercialApproved(input: { version: string }) {
  return input.version === PAYMENT_COMMERCIAL_APPROVAL_VERSION;
}

function configuredPaymentCommercialApprovalVersion() {
  return config.paymentCommercialApprovedVersion;
}

export function assertPaymentCommercialApprovalEnabled(
  input: { version: string } = { version: configuredPaymentCommercialApprovalVersion() },
  isProduction = production,
) {
  if (!isProduction || paymentCommercialApproved(input)) return;
  throw new HttpError(503,
    'Live checkout is unavailable until the current commercial and tax decision is approved.', {
      code: 'PAYMENT_COMMERCIAL_NOT_APPROVED',
    });
}

export type LiveCheckoutBlockReason =
  | 'LEGAL_DOCUMENTS_NOT_APPROVED'
  | 'PAYMENT_COMMERCIAL_NOT_APPROVED';

/** Configuration-derived launch gates shared by health and every
 * checkout. Club-specific merchant/account checks happen
 * only after a purchase target has been selected. */
export function liveCheckoutBlockReasons(isProduction = production): LiveCheckoutBlockReason[] {
  if (!isProduction) return [];
  const reasons: LiveCheckoutBlockReason[] = [];
  if (!legalAcceptanceEnabled(undefined, true)) reasons.push('LEGAL_DOCUMENTS_NOT_APPROVED');
  if (!paymentCommercialApproved({ version: configuredPaymentCommercialApprovalVersion() })) {
    reasons.push('PAYMENT_COMMERCIAL_NOT_APPROVED');
  }
  return reasons;
}

/** Real-money collection is unavailable until the club has supplied the
 * business and GST declarations shown to the buyer. Completeness is not
 * independent verification or a seller, supplier, or tax determination. */
export function assertBusinessDetailsReady(business: MerchantBusiness) {
  if (!merchantMissingFields(business).length) return;
  throw new HttpError(409, 'This club isn’t ready to take online payments yet. Please ask the club.', { code: 'ONLINE_PAYMENT_UNAVAILABLE' });
}

/** Who is being paid must still be who the buyer accepted, right up to the
 * call to Stripe. */
export function assertCurrentMerchant(accepted: AcceptedReview, business: MerchantBusiness) {
  assertBusinessDetailsReady(business);
  // Compare the facts, not a recomputed hash: a review read back from JSONB has
  // its keys in another order, so hashing it again never matches.
  const facts = (merchant: AcceptedReview['merchant']) => JSON.stringify(Object.entries(merchant).sort(([a], [b]) => a < b ? -1 : 1));
  if (facts(merchantReview(business)) !== facts(accepted.merchant)) throw reviewChanged();
}

/**
 * Retain correlation evidence without retaining the raw IP address or browser
 * string. The high-entropy, already-digested session ID keys a one-session
 * HMAC, so the same network/device cannot be tracked between login sessions.
 */
export function checkoutAcceptanceEvidence(input: { sessionId: string; ip?: string; userAgent?: string }) {
  const sessionFingerprint = createHash('sha256')
    .update(`courtly-checkout-session-v1:${input.sessionId}`).digest('hex');
  const requestFingerprint = createHmac('sha256', input.sessionId)
    .update(JSON.stringify({ ip: input.ip?.slice(0, 128) ?? '', userAgent: input.userAgent?.slice(0, 512) ?? '' }))
    .digest('hex');
  return { sessionFingerprint, requestFingerprint };
}

export function acceptedCheckoutData(
  review: AcceptedReview, evidence: { sessionFingerprint: string; requestFingerprint: string }, acceptedAt = new Date(),
) {
  const packageTerms = review.packageTermsVersion ? CHECKOUT_POLICIES.packageTerms : null;
  return {
    acceptedAt, acceptedTermsVersion: CHECKOUT_POLICIES.terms.version, acceptedTermsHash: CHECKOUT_POLICIES.terms.hash,
    acceptedCancellationPolicyVersion: CHECKOUT_POLICIES.cancellationRefunds.version,
    acceptedCancellationPolicyHash: CHECKOUT_POLICIES.cancellationRefunds.hash,
    acceptedPackageTermsVersion: packageTerms?.version ?? null, acceptedPackageTermsHash: packageTerms?.hash ?? null,
    acceptedReviewHash: review.reviewHash, acceptanceSessionFingerprint: evidence.sessionFingerprint,
    acceptanceRequestFingerprint: evidence.requestFingerprint, acceptanceEvidenceVersion: 1,
  };
}
