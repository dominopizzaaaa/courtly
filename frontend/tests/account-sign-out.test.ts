import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmAccountEmailChange, logoutAccount, resetAccountPassword } from '../src/lib/account-api';
import { readGuest, saveGuest } from '../src/lib/booking/guest';

const values = new Map<string, string>();
const store = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); },
  removeItem: (key: string) => { values.delete(key); },
};
const owner = 'a-person:club:TABLE';
const draft = { forOther: true, name: 'A child', age: '10' };

beforeEach(() => {
  values.clear();
  vi.stubGlobal('window', { sessionStorage: store, location: { pathname: '/account', search: '' }, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  saveGuest(owner, draft);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('guest privacy after actual sign-outs', () => {
  const actions = [
    ['signing out', () => logoutAccount()],
    ['resetting the password', () => resetAccountPassword('a-token', 'a-new-password')],
    ['confirming an email change', () => confirmAccountEmailChange('a-token')],
  ] as const;
  it.each(actions)('forgets the draft after %s succeeds', async (_name, action) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));
    await action();
    expect(readGuest(owner)).toBeNull();
  });
  it.each(actions)('keeps the draft when %s fails without signing out', async (_name, action) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Try again later' }, { status: 503 })));
    await expect(action()).rejects.toMatchObject({ status: 503 });
    expect(readGuest(owner)).toEqual(draft);
  });
});
