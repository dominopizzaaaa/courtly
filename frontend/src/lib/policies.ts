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
  terms: 'c712a1b7f58905b5793546e46503b8e2bf1e9412063c3ca81058c46627222484',
  acceptableUse: 'ff459740e633cc28989026fff9eb1c058f0a82c3dc3ae00c225e8d6ea123aa90',
  cancellationRefunds: '1b4aa8bd77967b3f4a6e20afa2c2f22620adbcb938c0180331572b3d08de8ca7',
  packageTerms: '3b1339667a8e258a638e62be815eabe647f5759795ef3a76b42f7e4d0e26feb5',
} as const;

// SHA-256 of the canonical ordered map { policyKey: { version, hash } }. The
// backend requires this exact value as well as the version before production
// acceptance paths are opened.
export const CURRENT_LEGAL_POLICY_SET_HASH = '4539cf0c5aaad4da0a44a245ddec9ae05d774591d333b6d95f434ffc7cbce676' as const;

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
