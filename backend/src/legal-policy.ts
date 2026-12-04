import { config, production } from './config.js';

export const CURRENT_TERMS_VERSION = '2026-12-04.2' as const;
export const CURRENT_PRIVACY_NOTICE_VERSION = '2026-12-04.2' as const;
export const CURRENT_LEGAL_POLICY_SET_HASH = '4539cf0c5aaad4da0a44a245ddec9ae05d774591d333b6d95f434ffc7cbce676' as const;

export const LEGAL_ROUTES = Object.freeze({
  terms: '/legal/terms',
  privacy: '/legal/privacy',
  acceptableUse: '/legal/acceptable-use',
  cancellationRefunds: '/legal/cancellation-refunds',
  packageTerms: '/legal/package-terms',
});

export const DATA_PROTECTION_OFFICER = Object.freeze({
  email: 'domksj23@gmail.com',
});

export function legalDocumentsApproved(input: { version: string; hash: string }) {
  return input.version === CURRENT_TERMS_VERSION && input.hash === CURRENT_LEGAL_POLICY_SET_HASH;
}

export function legalAcceptanceEnabled(
  input: { version: string; hash: string } = {
    version: config.legalDocumentsApprovedVersion, hash: config.legalDocumentsApprovedHash,
  },
  isProduction = production,
) {
  return !isProduction || legalDocumentsApproved(input);
}

export const LEGAL_DOCUMENTS_APPROVED = legalDocumentsApproved({
  version: config.legalDocumentsApprovedVersion,
  hash: config.legalDocumentsApprovedHash,
});
