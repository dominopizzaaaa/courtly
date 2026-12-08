import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CHECKOUT_POLICIES, CHECKOUT_POLICY_VERSION, acceptedCheckoutData, assertBusinessDetailsReady, assertCheckoutAcceptance, assertCurrentMerchant,
  assertPaymentCommercialApprovalEnabled, checkoutAcceptanceEvidence, liveCheckoutBlockReasons, merchantMissingFields, paymentCommercialApproved,
  PAYMENT_COMMERCIAL_APPROVAL_VERSION, publicReview, sealReview, type AcceptedReview, type CheckoutAcceptance, type MerchantBusiness,
} from '../src/payments/compliance.js';
import { CURRENT_LEGAL_POLICY_SET_HASH, legalAcceptanceEnabled, legalDocumentsApproved } from '../src/legal-policy.js';
import { config } from '../src/config.js';

const canonicalPolicies = JSON.parse(readFileSync(
  new URL('../../frontend/src/content/policies.json', import.meta.url), 'utf8',
)) as Record<string, { version: string; effectiveDate: string; [key: string]: unknown }>;

const readyBusiness: MerchantBusiness = {
  id: 'club_1', name: 'Baseline Table Tennis', legalName: 'Baseline Table Tennis Pte. Ltd.', registrationNumber: '202612345N',
  supportEmail: 'payments@baseline.example', supportAddress: '1 Court Lane, Singapore 123456', gstRegistrationStatus: 'NOT_REGISTERED', gstRegistrationNumber: null, pricesIncludeGst: null,
};
const review = (overrides: Partial<Parameters<typeof sealReview>[0]> & { merchant?: Partial<MerchantBusiness> } = {}) => {
  const { merchant, ...rest } = overrides;
  return sealReview({
    kind: 'PACKAGE', business: { ...readyBusiness, ...merchant }, purchaser: { name: 'Alex Player', email: 'alex@example.test' },
    item: { name: 'Ten hours', details: ['144 credits', 'For tables only'] }, amount: 12_000, currency: 'SGD', cancellationSummary: 'Ask the club.', ...rest,
  });
};
const acceptanceFor = (shown: AcceptedReview): CheckoutAcceptance => ({
  accepted: true, reviewHash: shown.reviewHash, termsVersion: CHECKOUT_POLICY_VERSION, cancellationPolicyVersion: CHECKOUT_POLICY_VERSION, packageTermsVersion: shown.packageTermsVersion,
});

describe('payment checkout compliance', () => {
  it('pins checkout policy versions and hashes to the canonical policy documents', () => {
    const policies = [
      ['terms', CHECKOUT_POLICIES.terms],
      ['cancellationRefunds', CHECKOUT_POLICIES.cancellationRefunds],
      ['packageTerms', CHECKOUT_POLICIES.packageTerms],
    ] as const;

    expect(CHECKOUT_POLICY_VERSION).toBe('2026-12-08.1');
    for (const [key, policy] of policies) {
      const canonical = canonicalPolicies[key]!;
      expect(policy.version).toBe(canonical.version);
      expect(policy.version.startsWith(canonical.effectiveDate)).toBe(true);
      expect(policy.hash).toBe(createHash('sha256').update(JSON.stringify(canonical)).digest('hex'));
      expect(policy.hash).toMatch(/^[a-f0-9]{64}$/u);
    }
    const allPolicyHashes = Object.fromEntries(Object.entries(canonicalPolicies).map(([key, policy]) => [
      key, { version: policy.version, hash: createHash('sha256').update(JSON.stringify(policy)).digest('hex') },
    ]));
    expect(CURRENT_LEGAL_POLICY_SET_HASH).toBe(
      createHash('sha256').update(JSON.stringify(allPolicyHashes)).digest('hex'),
    );
  });

  it('requires exact version and full policy-set hash for production publication approval', () => {
    expect(legalDocumentsApproved({
      version: CHECKOUT_POLICY_VERSION, hash: CURRENT_LEGAL_POLICY_SET_HASH,
    })).toBe(true);
    expect(legalDocumentsApproved({
      version: CHECKOUT_POLICY_VERSION, hash: '0'.repeat(64),
    })).toBe(false);
    expect(legalDocumentsApproved({
      version: 'superseded', hash: CURRENT_LEGAL_POLICY_SET_HASH,
    })).toBe(false);
    expect(legalAcceptanceEnabled({
      version: CHECKOUT_POLICY_VERSION, hash: CURRENT_LEGAL_POLICY_SET_HASH,
    }, true)).toBe(true);
    expect(legalAcceptanceEnabled({
      version: CHECKOUT_POLICY_VERSION, hash: '0'.repeat(64),
    }, true)).toBe(false);
    expect(legalAcceptanceEnabled({ version: '', hash: '' }, false)).toBe(true);
  });

  it('fails acceptance closed when an already-running production process loses exact approval', () => {
    const originalVersion = config.legalDocumentsApprovedVersion;
    const originalHash = config.legalDocumentsApprovedHash;
    config.legalDocumentsApprovedVersion = CHECKOUT_POLICY_VERSION;
    config.legalDocumentsApprovedHash = CURRENT_LEGAL_POLICY_SET_HASH;
    expect(legalDocumentsApproved({
      version: config.legalDocumentsApprovedVersion, hash: config.legalDocumentsApprovedHash,
    })).toBe(true);
    config.legalDocumentsApprovedHash = '0'.repeat(64);
    // Non-production test processes intentionally permit draft work, but the
    // pure production predicate remains exact and is what runtime startup uses.
    expect(legalDocumentsApproved({
      version: config.legalDocumentsApprovedVersion, hash: config.legalDocumentsApprovedHash,
    })).toBe(false);
    config.legalDocumentsApprovedVersion = originalVersion;
    config.legalDocumentsApprovedHash = originalHash;
  });

  it('requires an independent exact commercial approval for production live checkout', () => {
    expect(PAYMENT_COMMERCIAL_APPROVAL_VERSION).toBe('2026-12-08.1');
    expect(paymentCommercialApproved({ version: PAYMENT_COMMERCIAL_APPROVAL_VERSION })).toBe(true);
    expect(paymentCommercialApproved({ version: '' })).toBe(false);
    expect(paymentCommercialApproved({ version: '2026-09-28' })).toBe(false);

    expect(() => assertPaymentCommercialApprovalEnabled(
      { version: PAYMENT_COMMERCIAL_APPROVAL_VERSION }, true,
    )).not.toThrow();
    expect(() => assertPaymentCommercialApprovalEnabled({ version: '' }, false)).not.toThrow();
    expect(() => assertPaymentCommercialApprovalEnabled({ version: '' }, true))
      .toThrowError(expect.objectContaining({
        status: 503, details: { code: 'PAYMENT_COMMERCIAL_NOT_APPROVED' },
      }));

    // Legal publication approval is a separate decision and cannot satisfy
    // the commercial/tax gate.
    expect(legalDocumentsApproved({
      version: CHECKOUT_POLICY_VERSION, hash: CURRENT_LEGAL_POLICY_SET_HASH,
    })).toBe(true);
    expect(paymentCommercialApproved({ version: '' })).toBe(false);
  });

  it('reports every production launch gate that blocks live checkout', () => {
    const original = {
      legalVersion: config.legalDocumentsApprovedVersion, legalHash: config.legalDocumentsApprovedHash,
      commercialVersion: config.paymentCommercialApprovedVersion,
    };
    try {
      config.legalDocumentsApprovedVersion = '';
      config.legalDocumentsApprovedHash = '';
      config.paymentCommercialApprovedVersion = '';
      expect(liveCheckoutBlockReasons(true)).toEqual([
        'LEGAL_DOCUMENTS_NOT_APPROVED', 'PAYMENT_COMMERCIAL_NOT_APPROVED',
      ]);
      config.legalDocumentsApprovedVersion = CHECKOUT_POLICY_VERSION;
      config.legalDocumentsApprovedHash = CURRENT_LEGAL_POLICY_SET_HASH;
      config.paymentCommercialApprovedVersion = PAYMENT_COMMERCIAL_APPROVAL_VERSION;
      expect(liveCheckoutBlockReasons(true)).toEqual([]);
      expect(liveCheckoutBlockReasons(false)).toEqual([]);
    } finally {
      config.legalDocumentsApprovedVersion = original.legalVersion;
      config.legalDocumentsApprovedHash = original.legalHash;
      config.paymentCommercialApprovedVersion = original.commercialVersion;
    }
  });

  it('names the club, not Courtly, as the seller, and shows the browser no internal evidence', () => {
    for (const kind of ['PACKAGE', 'PASS', 'PLACE'] as const) {
      const sealed = review({ kind });
      expect(sealed.platform.role).toContain('The club sells and delivers the activity');
      expect(sealed.platform.role).toContain('Courtly is not a party to the sale');
      expect(sealed.packageTermsVersion).toBe(kind === 'PLACE' ? null : CHECKOUT_POLICY_VERSION);
      const shown = publicReview(sealed);
      expect(Object.keys(shown).sort()).toEqual(['amount', 'cancellation', 'currency', 'item', 'merchant', 'packageTermsVersion', 'reviewHash', 'termsVersion']);
      expect(shown.merchant).not.toHaveProperty('businessId');
    }
  });

  it('changes the hash with every fact the buyer sees, and only then', () => {
    const baseline = review();
    expect(review().reviewHash).toBe(baseline.reviewHash);
    for (const changed of [
      review({ purchaser: { name: 'Alex Player', email: 'other@example.test' } }), review({ merchant: { legalName: 'Another Seller' } }), review({ amount: 12_001 }),
      review({ item: { name: 'Ten hours', details: ['144 credits'] } }), review({ cancellationSummary: 'Different.' }), review({ kind: 'PASS' }),
    ]) expect(changed.reviewHash).not.toBe(baseline.reviewHash);
  });

  it('rejects acceptance of another review or another policy version', () => {
    const shown = review();
    const accepted = acceptanceFor(shown);
    expect(() => assertCheckoutAcceptance(shown, accepted)).not.toThrow();
    const changed = expect.objectContaining({ status: 409, details: { code: 'CHECKOUT_REVIEW_CHANGED' } });
    expect(() => assertCheckoutAcceptance(review({ amount: 1 }), accepted)).toThrowError(changed);
    for (const stale of [{ termsVersion: '2026-01-01' }, { cancellationPolicyVersion: '2026-01-01' }, { packageTermsVersion: null }]) {
      expect(() => assertCheckoutAcceptance(shown, { ...accepted, ...stale })).toThrowError(changed);
    }
  });

  it('requires an identified merchant and an explicit GST position', () => {
    const missing = (merchant: Partial<MerchantBusiness>) => merchantMissingFields({ ...readyBusiness, ...merchant });
    expect(missing({})).toEqual([]);
    expect(missing({ legalName: ' ', supportEmail: '', supportAddress: '', gstRegistrationStatus: 'NOT_DECLARED' }))
      .toEqual(['legal business name', 'support email', 'business/support address', 'GST registration status']);
    const registered = { gstRegistrationStatus: 'REGISTERED' };
    expect(missing(registered)).toEqual(['GST registration number', 'GST-inclusive displayed prices']);
    expect(missing({ ...registered, gstRegistrationNumber: 'M91234567X', pricesIncludeGst: false })).toEqual(['GST-inclusive displayed prices']);
    expect(missing({ ...registered, gstRegistrationNumber: 'M91234567X', pricesIncludeGst: true })).toEqual([]);
    expect(() => assertBusinessDetailsReady({ ...readyBusiness, legalName: '' })).toThrowError(expect.objectContaining({ status: 409, details: { code: 'ONLINE_PAYMENT_UNAVAILABLE' } }));
  });

  it('checks the merchant again right before Stripe, even for a review read back from the database', () => {
    const accepted = review();
    // JSONB stores keys in another order.
    const stored = { ...accepted, merchant: Object.fromEntries(Object.entries(accepted.merchant).reverse()) as AcceptedReview['merchant'] };
    expect(() => assertCurrentMerchant(stored, readyBusiness)).not.toThrow();
    expect(() => assertCurrentMerchant(stored, { ...readyBusiness, supportEmail: 'new@baseline.example' })).toThrowError(expect.objectContaining({ details: { code: 'CHECKOUT_REVIEW_CHANGED' } }));
    expect(() => assertCurrentMerchant(stored, { ...readyBusiness, gstRegistrationStatus: 'REGISTERED' })).toThrowError(expect.objectContaining({ details: { code: 'ONLINE_PAYMENT_UNAVAILABLE' } }));
  });

  it('stores the canonical policy evidence that was accepted', () => {
    const acceptedAt = new Date('2026-12-04T12:00:00.000Z');
    const evidence = { sessionFingerprint: 'a'.repeat(64), requestFingerprint: 'b'.repeat(64) };
    expect(acceptedCheckoutData(review(), evidence, acceptedAt)).toMatchObject({
      acceptedAt, acceptedTermsHash: CHECKOUT_POLICIES.terms.hash, acceptedCancellationPolicyHash: CHECKOUT_POLICIES.cancellationRefunds.hash,
      acceptedPackageTermsHash: CHECKOUT_POLICIES.packageTerms.hash, acceptedReviewHash: review().reviewHash, acceptanceEvidenceVersion: 1,
    });
    expect(acceptedCheckoutData(review({ kind: 'PLACE' }), evidence)).toMatchObject({ acceptedPackageTermsVersion: null, acceptedPackageTermsHash: null });
  });

  it('creates deterministic session-scoped fingerprints without retaining raw request identifiers', () => {
    const request = {
      sessionId: 'f'.repeat(64), ip: '203.0.113.42',
      userAgent: 'CourtlyBrowser/1.0 raw-user-agent-marker',
    };
    const first = checkoutAcceptanceEvidence(request);
    const repeated = checkoutAcceptanceEvidence(request);
    const changedRequest = checkoutAcceptanceEvidence({ ...request, ip: '198.51.100.7' });
    const changedSession = checkoutAcceptanceEvidence({ ...request, sessionId: 'e'.repeat(64) });

    expect(repeated).toEqual(first);
    expect(first).toEqual({
      sessionFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
      requestFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(changedRequest.sessionFingerprint).toBe(first.sessionFingerprint);
    expect(changedRequest.requestFingerprint).not.toBe(first.requestFingerprint);
    expect(changedSession.sessionFingerprint).not.toBe(first.sessionFingerprint);
    expect(changedSession.requestFingerprint).not.toBe(first.requestFingerprint);
    expect(JSON.stringify(first)).not.toContain(request.ip);
    expect(JSON.stringify(first)).not.toContain(request.userAgent);

    const boundedPrefix = { sessionId: request.sessionId, ip: 'i'.repeat(128), userAgent: 'u'.repeat(512) };
    expect(checkoutAcceptanceEvidence({
      ...boundedPrefix, ip: `${boundedPrefix.ip}first`, userAgent: `${boundedPrefix.userAgent}first`,
    })).toEqual(checkoutAcceptanceEvidence({
      ...boundedPrefix, ip: `${boundedPrefix.ip}second`, userAgent: `${boundedPrefix.userAgent}second`,
    }));
  });
});
