import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmAccountEmailChange, logoutAccount, resetAccountPassword } from '../src/lib/account-api';
import { readGuest, saveGuest } from '../src/lib/booking/guest';
import { keepClubDraft, readClubDraft } from '../src/lib/club-draft';
import { clubWaitsForEmail, setClubWaitsForEmail } from '../src/lib/email-verification';

const values = new Map<string, string>();
const store = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); },
  removeItem: (key: string) => { values.delete(key); },
};
const owner = 'a-person:club:TABLE';
const draft = { forOther: true, name: 'A child', age: '10' };
const clubDraft = { name: 'Table Tennis Club', address: '1 Lorong 1', slug: null, ownedMembershipIds: [] };

beforeEach(() => {
  values.clear();
  vi.stubGlobal('window', { sessionStorage: store, localStorage: store, location: { pathname: '/account', search: '' }, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  saveGuest(owner, draft);
  keepClubDraft('a-person', clubDraft);
  setClubWaitsForEmail('a-person');
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('draft privacy after actual sign-outs', () => {
  const actions = [
    ['signing out', () => logoutAccount()],
    ['resetting the password', () => resetAccountPassword('a-token', 'a-new-password')],
    ['confirming an email change', () => confirmAccountEmailChange('a-token')],
  ] as const;
  it.each(actions)('forgets the drafts after %s succeeds', async (_name, action) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));
    await action();
    expect(readGuest(owner)).toBeNull();
    expect(readClubDraft('a-person')).toBeNull();
    expect(clubWaitsForEmail('a-person')).toBe(false);
  });
  it.each(actions)('keeps the drafts when %s fails without signing out', async (_name, action) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Try again later' }, { status: 503 })));
    await expect(action()).rejects.toMatchObject({ status: 503 });
    expect(readGuest(owner)).toEqual(draft);
    expect(readClubDraft('a-person')).toEqual(clubDraft);
    expect(clubWaitsForEmail('a-person')).toBe(true);
  });
});
