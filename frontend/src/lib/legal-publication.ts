import { CURRENT_LEGAL_POLICY_SET_HASH, POLICY_EFFECTIVE_DATE } from './policies';

type LegalPublicationPayload = {
  legalPublication?: { approved?: unknown; version?: unknown; contentHash?: unknown };
};

export function isExactLegalPublicationApproval(value: unknown) {
  if (!value || typeof value !== 'object') return false;
  const publication = (value as LegalPublicationPayload).legalPublication;
  return publication?.approved === true
    && publication.version === POLICY_EFFECTIVE_DATE
    && publication.contentHash === CURRENT_LEGAL_POLICY_SET_HASH;
}

/**
 * `unknown` means the answer could not be read, which is not the same as the
 * policies being unapproved. Both keep the approved wording off the page.
 */
export type LegalPublicationStatus = 'approved' | 'not-approved' | 'unknown';

const statusTimeoutMs = 5_000;

export async function loadLegalPublicationStatus(): Promise<LegalPublicationStatus> {
  const configured = (process.env.BACKEND_URL || 'http://127.0.0.1:4000').trim().replace(/\/+$/u, '');
  const origin = /^https?:\/\//iu.test(configured) ? configured : `https://${configured}`;
  try {
    const response = await fetch(`${origin}/api/public/compliance`, {
      cache: 'no-store', signal: AbortSignal.timeout(statusTimeoutMs),
    });
    if (!response.ok) return 'unknown';
    const value: unknown = await response.json();
    // A reply without the publication record did not come from Courtly's API.
    if (!value || typeof value !== 'object' || !(value as LegalPublicationPayload).legalPublication) return 'unknown';
    return isExactLegalPublicationApproval(value) ? 'approved' : 'not-approved';
  } catch {
    return 'unknown';
  }
}
