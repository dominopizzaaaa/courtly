export type VerificationLocation = { hash: string; pathname: string; search: string };
let pendingFragmentToken: string | null = null;

/**
 * Read and remove the fragment-only bearer synchronously during the first
 * client render. Fragments do not reach the server, and scrubbing before an
 * effect runs keeps the bearer out of later navigation history and diagnostics.
 */
export function consumeVerificationToken(
  location: VerificationLocation,
  replaceState: (data: unknown, unused: string, url?: string | URL | null) => void,
  historyState: unknown = null,
) {
  const token = new URLSearchParams(location.hash.startsWith('#') ? location.hash.slice(1) : location.hash)
    .get('token')?.trim() || '';
  if (location.hash) replaceState(historyState, '', `${location.pathname}${location.search}`);
  return token;
}

export function consumeWindowVerificationToken() {
  if (typeof window === 'undefined') return '';
  const token = consumeVerificationToken(
    window.location, window.history.replaceState.bind(window.history), window.history.state,
  );
  // React development checks may initialize component state twice. Retain the
  // already-scrubbed value until the verification effect captures it.
  if (token) pendingFragmentToken = token;
  return token || pendingFragmentToken || '';
}

/**
 * The emailed link opens a fresh page, so this browser remembers that a club was
 * waiting for it. Where nothing can be stored, the page just says it is confirmed.
 */
const clubWaitsKey = 'courtly:club-waits-for-email';
export function setClubWaitsForEmail(waits: boolean) {
  try { if (waits) window.localStorage.setItem(clubWaitsKey, '1'); else window.localStorage.removeItem(clubWaitsKey); } catch { /* Storage can be unavailable. */ }
}
export function clubWaitsForEmail() {
  try { return window.localStorage.getItem(clubWaitsKey) === '1'; } catch { return false; }
}

export function releaseWindowVerificationToken(token: string) {
  if (pendingFragmentToken === token) pendingFragmentToken = null;
}
