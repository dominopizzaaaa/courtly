import { config, production } from './config.js';

export const CURRENT_TERMS_VERSION = '2026-12-08.2' as const;
export const CURRENT_PRIVACY_NOTICE_VERSION = '2026-12-08.2' as const;
export const CURRENT_LEGAL_POLICY_SET_HASH = '64a9f61ef65d9a168081b726160678a4d61d573e2eb9f16f6687949fcaf4c2c5' as const;

export const LEGAL_ROUTES = Object.freeze({
  terms: '/legal/terms',
  privacy: '/legal/privacy',
  acceptableUse: '/legal/acceptable-use',
  cancellationRefunds: '/legal/cancellation-refunds',
  packageTerms: '/legal/top-up-terms',
});

export const DATA_PROTECTION_OFFICER = Object.freeze({
  email: 'courtly.sg@gmail.com',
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
