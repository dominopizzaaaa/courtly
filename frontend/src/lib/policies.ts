/** Names the exact text. A second set on the same day gets ".2", so the version
 * and the day it takes effect are two facts. */
export const POLICY_VERSION = '2026-12-08.1' as const;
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
  privacy: '62a907a66cb859c65d95909e6ba5fb9cc07006acf3f68853d019558ab3b172f9',
  terms: '49c6232fa4c299c97aeb127e5cf7f26cd99fc9400a7488ab153e8f9174247444',
  acceptableUse: '4eb0b6617f6de04f2b931e9411ab47da6cc465bab730f5dae75138aad9174f6b',
  cancellationRefunds: 'b3cf6e12aea6724e95d13965396ea49efc2646b99baf707c0a0c5104c71be576',
  packageTerms: 'c864e49247886048f03eacb81d215465927369c46f7cde1d3c4e848f0c903fe4',
} as const;

// SHA-256 of the canonical ordered map { policyKey: { version, hash } }. The
// backend requires this exact value as well as the version before production
// acceptance paths are opened.
export const CURRENT_LEGAL_POLICY_SET_HASH = 'cd59164be848cdbf46d781dd5deedd5580570df7c4eb2d2bcf8f76ee9856565e' as const;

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
