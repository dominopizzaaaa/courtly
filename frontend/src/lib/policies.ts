/** Names the exact text. A second set on the same day gets ".2", so the version
 * and the day it takes effect are two facts. */
export const POLICY_VERSION = '2026-12-04.2' as const;
export const POLICY_EFFECTIVE_DATE = '2026-12-04' as const;
export const POLICY_EFFECTIVE_DATE_LABEL = '4 December 2026' as const;

export const CURRENT_PRIVACY_NOTICE_VERSION = POLICY_VERSION;
export const CURRENT_TERMS_VERSION = POLICY_VERSION;
export const CURRENT_ACCEPTABLE_USE_VERSION = POLICY_VERSION;
export const CURRENT_CANCELLATION_REFUND_POLICY_VERSION = POLICY_VERSION;
export const CURRENT_PACKAGE_TERMS_VERSION = POLICY_VERSION;

// SHA-256 of the canonical JSON value for each document in
// src/content/policies.json. Checkout records can retain these content-derived
// identifiers even when a stable policy URL later serves a newer version.
export const POLICY_CONTENT_HASHES = {
  privacy: '2c8fda0b454d1ad1fb32f1d3324321f09fb4607ca3463fbc85d9f540f78843d8',
  terms: '5358da1ab8c7b4b28d204f6b2c319667d8365352d41004421b22749671c7cd1b',
  acceptableUse: 'ff459740e633cc28989026fff9eb1c058f0a82c3dc3ae00c225e8d6ea123aa90',
  cancellationRefunds: 'dd884d456f988e5b4ce2e239b699f723111358e1e4422910b54686a461495812',
  packageTerms: 'c1f50efd88e2579bdd12373cc040525afa41196cd88cab1358c6a44449e54539',
} as const;

// SHA-256 of the canonical ordered map { policyKey: { version, hash } }. The
// backend requires this exact value as well as the version before production
// acceptance paths are opened.
export const CURRENT_LEGAL_POLICY_SET_HASH = '543dfdeb44e05e2d6a9e5d3e9c197ccd2c035521205ad6ab31dde420b75cac8a' as const;

export const COURTLY_CONTACT_EMAIL = 'domksj23@gmail.com' as const;

export const POLICY_PATHS = {
  privacy: '/legal/privacy',
  terms: '/legal/terms',
  acceptableUse: '/legal/acceptable-use',
  cancellationRefunds: '/legal/cancellation-refunds',
  packageTerms: '/legal/package-terms',
} as const;

export const POLICY_DOCUMENTS = [
  { key: 'privacy', title: 'Privacy Notice', shortTitle: 'Privacy', path: POLICY_PATHS.privacy, version: CURRENT_PRIVACY_NOTICE_VERSION },
  { key: 'terms', title: 'Terms of Service', shortTitle: 'Terms', path: POLICY_PATHS.terms, version: CURRENT_TERMS_VERSION },
  { key: 'acceptableUse', title: 'Acceptable Use & Safeguarding Policy', shortTitle: 'Safety and acceptable use', path: POLICY_PATHS.acceptableUse, version: CURRENT_ACCEPTABLE_USE_VERSION },
  { key: 'cancellationRefunds', title: 'Cancellation & Refund Policy', shortTitle: 'Cancellations and refunds', path: POLICY_PATHS.cancellationRefunds, version: CURRENT_CANCELLATION_REFUND_POLICY_VERSION },
  { key: 'packageTerms', title: 'Package & Membership Terms', shortTitle: 'Packages and memberships', path: POLICY_PATHS.packageTerms, version: CURRENT_PACKAGE_TERMS_VERSION },
] as const;

export type PolicyDocumentKey = (typeof POLICY_DOCUMENTS)[number]['key'];

export function policyDocument(key: PolicyDocumentKey) {
  return POLICY_DOCUMENTS.find(document => document.key === key)!;
}
