import { config, production } from './config.js';

export const CURRENT_TERMS_VERSION = '2026-12-04.2' as const;
export const CURRENT_PRIVACY_NOTICE_VERSION = '2026-12-04.2' as const;
export const CURRENT_LEGAL_POLICY_SET_HASH = '543dfdeb44e05e2d6a9e5d3e9c197ccd2c035521205ad6ab31dde420b75cac8a' as const;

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
