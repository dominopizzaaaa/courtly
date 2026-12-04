import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  authDestination, clearMfaLoginChallenge, consumeFragmentToken, isRecentAuthRequired, readMfaLoginChallenge,
  readMfaReturnPath, readResetReturn, rememberResetReturn, safeLocalReturnPath, signInHref, storeMfaLoginChallenge,
} from '../src/lib/account-security';
import { registerRecentAuthHandler, requestRecentAuthentication } from '../src/lib/recent-auth-coordinator';
import type { MfaRequired } from '../src/lib/contract';

afterEach(() => { vi.unstubAllGlobals(); });

describe('account security fragment handling', () => {
  it('extracts and scrubs a one-time bearer without putting it in the request URL', () => {
    const replaceState = vi.fn();
    expect(consumeFragmentToken({
      pathname: '/account/reset-password', search: '?source=email', hash: '#token=reset_bearer&ignored=value',
    }, replaceState, { navigation: true })).toBe('reset_bearer');
    expect(replaceState).toHaveBeenCalledWith({ navigation: true }, '', '/account/reset-password?source=email');
  });

  it('rejects external and protocol-relative return destinations', () => {
    expect(safeLocalReturnPath('/manage?tab=profile')).toBe('/manage?tab=profile');
    expect(safeLocalReturnPath('//attacker.example')).toBeNull();
    expect(safeLocalReturnPath('https://attacker.example')).toBeNull();
    expect(safeLocalReturnPath('/safe\\redirect')).toBeNull();
    // Browsers drop tabs and line breaks, which would leave //attacker.example.
    expect(safeLocalReturnPath('/\t/attacker.example')).toBeNull();
    expect(safeLocalReturnPath('/\n/attacker.example')).toBeNull();
  });
});

describe('MFA login challenge storage', () => {
  const challenge: MfaRequired = {
    mfaRequired: true, challengeId: 'challenge-1', methods: ['TOTP', 'RECOVERY_CODE'],
    expiresAt: '2099-01-01T00:00:00.000Z',
  };

  it('stores only the bounded challenge and a safe return path', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('window', { sessionStorage: {
      setItem: (key: string, value: string) => values.set(key, value),
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
    } });
    storeMfaLoginChallenge(challenge, '/account/security');
    expect(readMfaLoginChallenge()).toEqual({ ...challenge, returnTo: '/account/security' });
    clearMfaLoginChallenge();
    expect(readMfaLoginChallenge()).toBeNull();
  });

  it('fails closed for expired or malformed challenges', () => {
    const storage = { getItem: () => JSON.stringify({ ...challenge, expiresAt: '2000-01-01T00:00:00.000Z' }) };
    expect(readMfaLoginChallenge(storage)).toBeNull();
    // Starting again still leads back to what they were doing.
    expect(readMfaReturnPath({ getItem: () => JSON.stringify({ ...challenge, expiresAt: '2000-01-01T00:00:00.000Z', returnTo: '/wallet' }) })).toBe('/wallet');
    expect(readMfaLoginChallenge({ getItem: () => '{not json' })).toBeNull();
  });
});

describe('post-login destination', () => {
  it('returns to a safe page and ignores an external one', () => {
    expect(authDestination('/c/club/book')).toBe('/c/club/book');
    expect(authDestination('//attacker.example')).toBe('/');
    expect(signInHref('/invite/abc')).toBe('/login?next=%2Finvite%2Fabc');
    expect(signInHref(null, '/signup')).toBe('/signup');
  });

  it('never returns to a page for signing in', () => {
    for (const path of ['/login', '/login?next=/login', '/signup', '/auth/mfa', '/forgot-password', '/account/reset-password', '/x/../login']) expect(authDestination(path)).toBe('/');
    expect(authDestination('/account/security')).toBe('/account/security');
    expect(authDestination('/c/club/confirm?kind=TABLE&date=2026-12-10')).toBe('/c/club/confirm?kind=TABLE&date=2026-12-10');
  });

  it('remembers what someone was doing while they reset their password, in this browser and for a while', () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
    rememberResetReturn('/c/club/confirm?kind=TABLE', storage);
    expect(readResetReturn(storage)).toBe('/c/club/confirm?kind=TABLE');
    values.forEach((value, key) => values.set(key, JSON.stringify({ ...JSON.parse(value), until: Date.now() - 1 })));
    expect(readResetReturn(storage)).toBeNull();
    values.forEach((_value, key) => values.set(key, JSON.stringify({ path: '//attacker.example', until: Date.now() + 1000 })));
    expect(readResetReturn(storage)).toBeNull();
    // Asking without a booking on the way forgets an older one.
    rememberResetReturn('/wallet', storage); rememberResetReturn(null, storage);
    expect(readResetReturn(storage)).toBeNull();
    expect(readResetReturn({ getItem: () => '{not json' })).toBeNull();
  });
});

describe('recent authentication errors', () => {
  it('recognizes only the stable 428 code', () => {
    expect(isRecentAuthRequired({ status: 428, details: { code: 'RECENT_AUTH_REQUIRED' } })).toBe(true);
    expect(isRecentAuthRequired({ status: 401, details: { code: 'RECENT_AUTH_REQUIRED' } })).toBe(false);
    expect(isRecentAuthRequired({ status: 428, details: { code: 'OTHER' } })).toBe(false);
  });

  it('coalesces concurrent protected actions behind one credential prompt', async () => {
    let release!: () => void;
    const prompt = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    const unregister = registerRecentAuthHandler(prompt);
    const first = requestRecentAuthentication();
    const second = requestRecentAuthentication();
    expect(prompt).toHaveBeenCalledTimes(1);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    unregister();
  });

  it('reports no prompt when the app provider is not mounted', async () => {
    expect(await requestRecentAuthentication()).toBe(false);
  });
});
