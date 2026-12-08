import type { MfaRequired } from './contract';

export type BrowserLocation = { hash: string; pathname: string; search: string };
export type StoredMfaChallenge = MfaRequired & { returnTo: string | null };

const mfaChallengeKey = 'courtly:mfa-login-challenge';
const pendingFragmentTokens = new Map<string, string>();

export function isRecentAuthRequired(value: unknown) {
  if (!value || typeof value !== 'object') return false;
  const error = value as { status?: unknown; details?: unknown };
  if (error.status !== 428 || !error.details || typeof error.details !== 'object') return false;
  return (error.details as { code?: unknown }).code === 'RECENT_AUTH_REQUIRED';
}

export function safeLocalReturnPath(value: string | null | undefined) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  try {
    return new URL(value, 'https://courtly.local').origin === 'https://courtly.local' ? value : null;
  } catch {
    return null;
  }
}

/** Pages that make no sense once someone is signed in. Confirming an email does:
 * it needs the account's session, so its page sends people to sign in and back. */
const signInPages = /^\/(?:login|signup|for-clubs\/login|for-clubs\/signup|forgot-password|reset-password|auth\/mfa|account\/reset-password)\/?$/u;
/** Where someone was going before they had to sign in, or null. */
export function signInReturnPath(requested: string | null | undefined) {
  const path = safeLocalReturnPath(requested);
  return path && !signInPages.test(new URL(path, 'https://courtly.local').pathname) ? path : null;
}
/** Where to go after signing in: what they were doing, or their own home page. */
export const authDestination = (requested?: string | null) => signInReturnPath(requested) ?? '/';
/** A link to one of the sign-in pages that comes back here afterwards. */
export const signInHref = (returnTo: string | null, page: '/login' | '/signup' | '/forgot-password' = '/login') => returnTo ? `${page}?${new URLSearchParams({ next: returnTo })}` : page;

const resetReturnKey = 'courtly:after-password-reset';
/** Longer than a reset link works. */
const resetReturnMs = 60 * 60_000;
type Keep = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const browserStorage = (): Keep | null => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };

/** The link in a password email opens on its own, often in a new tab. Only this
 * browser remembers what the person was doing; the email says nothing about it. */
export function rememberResetReturn(returnTo: string | null, storage = browserStorage()) {
  const path = signInReturnPath(returnTo);
  try { if (path) storage?.setItem(resetReturnKey, JSON.stringify({ path, until: Date.now() + resetReturnMs })); else storage?.removeItem(resetReturnKey); } catch { /* Storage can be unavailable. */ }
}
export function readResetReturn(storage: Pick<Storage, 'getItem'> | null = browserStorage()): string | null {
  try {
    const kept = JSON.parse(storage?.getItem(resetReturnKey) ?? 'null') as { path?: string; until?: number } | null;
    return kept && typeof kept.path === 'string' && Number(kept.until) > Date.now() ? signInReturnPath(kept.path) : null;
  } catch { return null; }
}

export function consumeFragmentToken(
  location: BrowserLocation,
  replaceState: (data: unknown, unused: string, url?: string | URL | null) => void,
  historyState: unknown = null,
) {
  const token = new URLSearchParams(location.hash.startsWith('#') ? location.hash.slice(1) : location.hash)
    .get('token')?.trim() || '';
  if (location.hash) replaceState(historyState, '', `${location.pathname}${location.search}`);
  return token;
}

export function consumeWindowFragmentToken() {
  if (typeof window === 'undefined') return '';
  const key = window.location.pathname;
  const token = consumeFragmentToken(
    window.location, window.history.replaceState.bind(window.history), window.history.state,
  );
  if (token) pendingFragmentTokens.set(key, token);
  return token || pendingFragmentTokens.get(key) || '';
}

export function releaseWindowFragmentToken(token: string) {
  for (const [key, value] of pendingFragmentTokens) if (value === token) pendingFragmentTokens.delete(key);
}

export function storeMfaLoginChallenge(challenge: MfaRequired, returnTo?: string | null) {
  if (typeof window === 'undefined') return;
  const value: StoredMfaChallenge = { ...challenge, returnTo: safeLocalReturnPath(returnTo) };
  try { window.sessionStorage.setItem(mfaChallengeKey, JSON.stringify(value)); } catch { /* Storage can be unavailable. */ }
}

export function readMfaLoginChallenge(storage?: Pick<Storage, 'getItem'>): StoredMfaChallenge | null {
  const source = storage ?? (typeof window === 'undefined' ? null : window.sessionStorage);
  if (!source) return null;
  let raw: string | null;
  try { raw = source.getItem(mfaChallengeKey); } catch { return null; }
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredMfaChallenge>;
    if (value.mfaRequired !== true || typeof value.challengeId !== 'string' || !value.challengeId
      || typeof value.expiresAt !== 'string' || !Array.isArray(value.methods)) return null;
    const methods = value.methods.filter(method => method === 'TOTP' || method === 'RECOVERY_CODE');
    const expiresAt = new Date(value.expiresAt).getTime();
    if (!methods.length || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
    return {
      mfaRequired: true, challengeId: value.challengeId, expiresAt: value.expiresAt, methods,
      returnTo: safeLocalReturnPath(value.returnTo),
    };
  } catch {
    return null;
  }
}

/** What the person was doing, also when the step itself has expired. */
export function readMfaReturnPath(storage?: Pick<Storage, 'getItem'>): string | null {
  try { return signInReturnPath((JSON.parse((storage ?? window.sessionStorage).getItem(mfaChallengeKey) ?? 'null') as { returnTo?: string } | null)?.returnTo); } catch { return null; }
}

export function clearMfaLoginChallenge(storage?: Pick<Storage, 'removeItem'>) {
  const source = storage ?? (typeof window === 'undefined' ? null : window.sessionStorage);
  try { source?.removeItem(mfaChallengeKey); } catch { /* Nothing sensitive is retained elsewhere. */ }
}
