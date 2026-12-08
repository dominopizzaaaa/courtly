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
 * The emailed link opens a fresh page, so this browser remembers which account
 * was setting up a club. Where storage is unavailable, the page just says the email is confirmed.
 */
const clubWaitsKey = 'courtly:club-waits-for-email';
export function setClubWaitsForEmail(userId: string) {
  try { window.localStorage.setItem(clubWaitsKey, userId); } catch { /* Storage can be unavailable. */ }
}
export function clubWaitsForEmail(userId: string) {
  try { return window.localStorage.getItem(clubWaitsKey) === userId; } catch { return false; }
}
export function forgetClubWaitsForEmail(userId?: string) {
  try { if (userId === undefined || clubWaitsForEmail(userId)) window.localStorage.removeItem(clubWaitsKey); } catch { /* Storage can be unavailable. */ }
}

export function releaseWindowVerificationToken(token: string) {
  if (pendingFragmentToken === token) pendingFragmentToken = null;
}

/**
 * Confirming an address needs the emailed link and the account's own session.
 * A link opened while signed out waits in this tab, and only this tab, while the
 * person signs in, then the page takes it back once. It never outlives the tab.
 */
const linkWaitingKey = 'courtly:link-waiting-for-sign-in';
type LinkPage = '/account/verify-email' | '/account/confirm-email';
const tabStorage = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null => {
  try { return typeof window === 'undefined' ? null : window.sessionStorage; } catch { return null; }
};
export function keepLinkForSignIn(page: LinkPage, token: string, storage = tabStorage()) {
  try { storage?.setItem(linkWaitingKey, JSON.stringify({ page, token })); } catch { /* Storage can be unavailable. */ }
}
/** The link this tab kept for `page`, removed as it is read. Empty when none. */
export function takeLinkAfterSignIn(page: LinkPage, storage = tabStorage()) {
  try {
    const kept = JSON.parse(storage?.getItem(linkWaitingKey) ?? 'null') as { page?: unknown; token?: unknown } | null;
    if (kept?.page !== page || typeof kept.token !== 'string') return '';
    storage?.removeItem(linkWaitingKey);
    return kept.token;
  } catch { return ''; }
}
export function forgetLinkForSignIn(storage = tabStorage()) {
  try { storage?.removeItem(linkWaitingKey); } catch { /* Storage can be unavailable. */ }
}
