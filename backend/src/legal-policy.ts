import { config, production } from './config.js';

export const CURRENT_TERMS_VERSION = '2026-12-07.1' as const;
export const CURRENT_PRIVACY_NOTICE_VERSION = '2026-12-07.1' as const;
export const CURRENT_LEGAL_POLICY_SET_HASH = '5b9515cb3e32445ae9d18c8b082609f7623f3d6d8da5da6a240450db3d7b50b6' as const;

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
