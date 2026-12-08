import { afterEach, describe, expect, it, vi } from 'vitest';
import { clubWaitsForEmail, consumeVerificationToken, forgetClubWaitsForEmail, setClubWaitsForEmail } from '../src/lib/email-verification';

describe('email verification fragment', () => {
  it('extracts the bearer and removes the entire fragment before callers can send it', () => {
    const replaceState = vi.fn();
    const state = { navigation: 'state' };
    const token = consumeVerificationToken({
      pathname: '/account/verify-email', search: '?source=inbox',
      hash: '#token=secure_bearer&ignored=value',
    }, replaceState, state);

    expect(token).toBe('secure_bearer');
    expect(replaceState).toHaveBeenCalledOnce();
    expect(replaceState).toHaveBeenCalledWith(state, '', '/account/verify-email?source=inbox');
  });

  it('returns no bearer and does not rewrite a URL with no fragment', () => {
    const replaceState = vi.fn();
    expect(consumeVerificationToken({
      pathname: '/account/verify-email', search: '', hash: '',
    }, replaceState)).toBe('');
    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe('a club waiting for a confirmed email', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is remembered in this browser for the same account until it is created', () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) } });
    expect(clubWaitsForEmail('u1')).toBe(false);
    stored.set('courtly:club-waits-for-email', '1');
    expect(clubWaitsForEmail('u1')).toBe(false);
    setClubWaitsForEmail('u1');
    expect(clubWaitsForEmail('u1')).toBe(true);
    expect(clubWaitsForEmail('u2')).toBe(false);
    forgetClubWaitsForEmail('u2');
    expect(clubWaitsForEmail('u1')).toBe(true);
    forgetClubWaitsForEmail('u1');
    expect(clubWaitsForEmail('u1')).toBe(false);
  });
  it('is simply forgotten where nothing can be stored', () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('SecurityError'); } });
    expect(() => setClubWaitsForEmail('u1')).not.toThrow();
    expect(() => forgetClubWaitsForEmail()).not.toThrow();
    expect(clubWaitsForEmail('u1')).toBe(false);
  });
});

describe('a link opened while signed out', () => {
  const storage = () => { const kept = new Map<string, string>(); return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }; };
  it('waits in this tab for its own page, and is taken back once', async () => {
    const { keepLinkForSignIn, takeLinkAfterSignIn } = await import('../src/lib/email-verification');
    const tab = storage();
    keepLinkForSignIn('/account/verify-email', 'kept_token', tab);
    expect(takeLinkAfterSignIn('/account/confirm-email', tab)).toBe('');
    expect(takeLinkAfterSignIn('/account/verify-email', tab)).toBe('kept_token');
    expect(takeLinkAfterSignIn('/account/verify-email', tab)).toBe('');
  });
  it('lets sign-in come back to the confirming pages', async () => {
    const { signInReturnPath } = await import('../src/lib/account-security');
    expect(signInReturnPath('/account/verify-email')).toBe('/account/verify-email');
    expect(signInReturnPath('/account/confirm-email')).toBe('/account/confirm-email');
    expect(signInReturnPath('/login')).toBeNull();
  });
});
