export const POLICY_EFFECTIVE_DATE = '2026-12-04' as const;
export const POLICY_EFFECTIVE_DATE_LABEL = '4 December 2026' as const;

export const CURRENT_PRIVACY_NOTICE_VERSION = POLICY_EFFECTIVE_DATE;
export const CURRENT_CHILD_PRIVACY_NOTICE_VERSION = POLICY_EFFECTIVE_DATE;
export const CURRENT_TERMS_VERSION = POLICY_EFFECTIVE_DATE;
export const CURRENT_ACCEPTABLE_USE_VERSION = POLICY_EFFECTIVE_DATE;
export const CURRENT_CANCELLATION_REFUND_POLICY_VERSION = POLICY_EFFECTIVE_DATE;
export const CURRENT_PACKAGE_TERMS_VERSION = POLICY_EFFECTIVE_DATE;

// SHA-256 of the canonical JSON value for each document in
// src/content/policies.json. Checkout records can retain these content-derived
// identifiers even when a stable policy URL later serves a newer version.
export const POLICY_CONTENT_HASHES = {
  privacy: 'ae282a0af2198e13574cc7874dee3283b3c8da9a0a4903a2e8e517329c092d7e',
  childPrivacy: '84484853609df7a6215b5a205080f26042cd140da2df5d583affb6c5526e7ad2',
  terms: '137b5e254b7426f53b0407888f6b72dcc4d45eba033d20f0df070d79da731b41',
  acceptableUse: '0a75d2e6450664c17beae636f5b4831e2d12dccf8d73b5b1d39d1359a407df65',
  cancellationRefunds: '0c914a7c4b0fa36055518784fc4aa6d0eb43ca764ebe9a9b9371baa34ecba735',
  packageTerms: 'ad306362c8c54679b227f126dd5c866e465ac78177bdafdc696bc7b087c262b2',
} as const;

// SHA-256 of the canonical ordered map { policyKey: { version, hash } }. The
// backend requires this exact value as well as the version before production
// acceptance paths are opened.
export const CURRENT_LEGAL_POLICY_SET_HASH = '9070765beb62e02e9965e70f3945a972077d63d651e325aea6c3e3a23f0c8435' as const;

export const COURTLY_CONTACT_EMAIL = 'domksj23@gmail.com' as const;

export const POLICY_PATHS = {
  privacy: '/legal/privacy',
  childPrivacy: '/legal/child-privacy',
  terms: '/legal/terms',
  acceptableUse: '/legal/acceptable-use',
  cancellationRefunds: '/legal/cancellation-refunds',
  packageTerms: '/legal/package-terms',
} as const;

export const POLICY_DOCUMENTS = [
  { key: 'privacy', title: 'Privacy Notice', shortTitle: 'Privacy', path: POLICY_PATHS.privacy, version: CURRENT_PRIVACY_NOTICE_VERSION },
  { key: 'childPrivacy', title: 'Child Privacy Notice', shortTitle: 'Child privacy', path: POLICY_PATHS.childPrivacy, version: CURRENT_CHILD_PRIVACY_NOTICE_VERSION },
  { key: 'terms', title: 'Terms of Service', shortTitle: 'Terms', path: POLICY_PATHS.terms, version: CURRENT_TERMS_VERSION },
  { key: 'acceptableUse', title: 'Acceptable Use & Safeguarding Policy', shortTitle: 'Safety and acceptable use', path: POLICY_PATHS.acceptableUse, version: CURRENT_ACCEPTABLE_USE_VERSION },
  { key: 'cancellationRefunds', title: 'Cancellation & Refund Policy', shortTitle: 'Cancellations and refunds', path: POLICY_PATHS.cancellationRefunds, version: CURRENT_CANCELLATION_REFUND_POLICY_VERSION },
  { key: 'packageTerms', title: 'Package Terms', shortTitle: 'Packages', path: POLICY_PATHS.packageTerms, version: CURRENT_PACKAGE_TERMS_VERSION },
] as const;

export type PolicyDocumentKey = (typeof POLICY_DOCUMENTS)[number]['key'];

export function policyDocument(key: PolicyDocumentKey) {
  return POLICY_DOCUMENTS.find(document => document.key === key)!;
}
