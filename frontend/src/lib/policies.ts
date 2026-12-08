/** Names the exact text. A second set on the same day gets ".2", so the version
 * and the day it takes effect are two facts. */
export const POLICY_VERSION = '2026-12-08.2' as const;
export const POLICY_EFFECTIVE_DATE = '2026-12-08' as const;
export const POLICY_EFFECTIVE_DATE_LABEL = '8 December 2026' as const;

export const CURRENT_PRIVACY_NOTICE_VERSION = POLICY_VERSION;
export const CURRENT_TERMS_VERSION = POLICY_VERSION;
export const CURRENT_ACCEPTABLE_USE_VERSION = POLICY_VERSION;
export const CURRENT_CANCELLATION_REFUND_POLICY_VERSION = POLICY_VERSION;
export const CURRENT_PACKAGE_TERMS_VERSION = POLICY_VERSION;

// SHA-256 of the canonical JSON value for each document in
// src/content/policies.json. Checkout records can retain these content-derived
// identifiers even when a stable policy URL later serves a newer version.
export const POLICY_CONTENT_HASHES = {
  privacy: 'e276b94a32b1b84e69fa401b8c9dd74fb012e51bd478d171968cf90f5aff10cd',
  terms: 'c597935278d42310eb4fe1bc5a655b2004347ea2499a64f82c2a1d948e20f1f0',
  acceptableUse: '3031d1d1c8810e56b6bbd94f9fe356eaef8b20dd92917da0d8973a1ae4812c13',
  cancellationRefunds: '3e33efce788a4733f1fc1bfc721cd1d18269aa09b34a93538834d006f12da2c4',
  packageTerms: '9115199c89ac3486f7b876e7d5202644dfd245fdfc0bbac541ac948fc0a0a641',
} as const;

// SHA-256 of the canonical ordered map { policyKey: { version, hash } }. The
// backend requires this exact value as well as the version before production
// acceptance paths are opened.
export const CURRENT_LEGAL_POLICY_SET_HASH = '64a9f61ef65d9a168081b726160678a4d61d573e2eb9f16f6687949fcaf4c2c5' as const;

export const COURTLY_CONTACT_EMAIL = 'courtly.sg@gmail.com' as const;

export const POLICY_PATHS = {
  privacy: '/legal/privacy',
  terms: '/legal/terms',
  acceptableUse: '/legal/acceptable-use',
  cancellationRefunds: '/legal/cancellation-refunds',
  packageTerms: '/legal/top-up-terms',
} as const;

export const POLICY_DOCUMENTS = [
  { key: 'privacy', title: 'Privacy Notice', shortTitle: 'Privacy', path: POLICY_PATHS.privacy, version: CURRENT_PRIVACY_NOTICE_VERSION },
  { key: 'terms', title: 'Terms of Service', shortTitle: 'Terms', path: POLICY_PATHS.terms, version: CURRENT_TERMS_VERSION },
  { key: 'acceptableUse', title: 'Acceptable Use & Safeguarding Policy', shortTitle: 'Safety and acceptable use', path: POLICY_PATHS.acceptableUse, version: CURRENT_ACCEPTABLE_USE_VERSION },
  { key: 'cancellationRefunds', title: 'Cancellation & Refund Policy', shortTitle: 'Cancellations and refunds', path: POLICY_PATHS.cancellationRefunds, version: CURRENT_CANCELLATION_REFUND_POLICY_VERSION },
  { key: 'packageTerms', title: 'Top-up & Membership Terms', shortTitle: 'Top-ups and memberships', path: POLICY_PATHS.packageTerms, version: CURRENT_PACKAGE_TERMS_VERSION },
] as const;

export type PolicyDocumentKey = (typeof POLICY_DOCUMENTS)[number]['key'];

export function policyDocument(key: PolicyDocumentKey) {
  return POLICY_DOCUMENTS.find(document => document.key === key)!;
}
