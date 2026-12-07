/** Names the exact text. A second set on the same day gets ".2", so the version
 * and the day it takes effect are two facts. */
export const POLICY_VERSION = '2026-12-07.1' as const;
export const POLICY_EFFECTIVE_DATE = '2026-12-07' as const;
export const POLICY_EFFECTIVE_DATE_LABEL = '7 December 2026' as const;

export const CURRENT_PRIVACY_NOTICE_VERSION = POLICY_VERSION;
export const CURRENT_TERMS_VERSION = POLICY_VERSION;
export const CURRENT_ACCEPTABLE_USE_VERSION = POLICY_VERSION;
export const CURRENT_CANCELLATION_REFUND_POLICY_VERSION = POLICY_VERSION;
export const CURRENT_PACKAGE_TERMS_VERSION = POLICY_VERSION;

// SHA-256 of the canonical JSON value for each document in
// src/content/policies.json. Checkout records can retain these content-derived
// identifiers even when a stable policy URL later serves a newer version.
export const POLICY_CONTENT_HASHES = {
  privacy: '24b56b2c1651ea94b927d46c3089d960eb64428ee21328efa4f819894367decd',
  terms: '6fdf374d054632abacc5b101d055cdcec0488e629169f1a16c6ea1a4f0723dd3',
  acceptableUse: '5d60fbd5d82a3287121ce7709c3ab3569cf0da22eba7ea90bd5e2b7c2c5fa2fe',
  cancellationRefunds: '7cd6323525511b793b649f14212590b7ed6b5afc1e251ed4a6d5892590509583',
  packageTerms: 'cc20e87c58073d69853003b60c202e5e8f4d0291506f3ef3fd350538caf2b373',
} as const;

// SHA-256 of the canonical ordered map { policyKey: { version, hash } }. The
// backend requires this exact value as well as the version before production
// acceptance paths are opened.
export const CURRENT_LEGAL_POLICY_SET_HASH = '5b9515cb3e32445ae9d18c8b082609f7623f3d6d8da5da6a240450db3d7b50b6' as const;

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
