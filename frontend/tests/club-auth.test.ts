import { describe, expect, it } from 'vitest';
import { clubSignInDestination } from '../src/lib/club-auth';
import { clubCreatedSinceDraft, forgetClubDraft, keepClubDraft, ownedClubMembershipIds, readClubDraft } from '../src/lib/club-draft';
import type { Me, MyClubRole } from '../src/lib/contract';
import { signupErrors, signupInput } from '../src/lib/signup';

const role = (slug: string, values: Partial<MyClubRole> = {}): MyClubRole => ({
  slug, name: slug, logoUrl: null, status: 'LIVE', memberId: `m-${slug}`, isOwner: false, isCoach: false, permissions: [], ...values,
});
const account = (clubs: MyClubRole[]): Me => ({ user: { id: 'u1', name: 'Nadia', email: 'nadia@example.com', phone: '+65 8123 4567', emailVerified: true }, clubs, unreadNotifications: 0 });
const memory = () => { const kept = new Map<string, string>(); return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), kept }; };

describe('where club sign-in sends someone', () => {
  it('goes back to what they were doing first', () => {
    expect(clubSignInDestination('/manage/a/calendar', account([role('a', { isOwner: true })]))).toBe('/manage/a/calendar');
  });
  it('opens the one club they run, or the list of several', () => {
    expect(clubSignInDestination(null, account([role('a', { isOwner: true })]))).toBe('/manage/a');
    expect(clubSignInDestination(null, account([role('a', { isOwner: true }), role('b', { permissions: ['BOOKINGS'] })]))).toBe('/manage');
  });
  it('keeps a player, or someone who only coaches, on the page to say no club is run yet', () => {
    expect(clubSignInDestination(null, account([]))).toBeNull();
    expect(clubSignInDestination(null, account([role('a', { isCoach: true })]))).toBeNull();
  });
  it('never returns to a sign-in page or another site', () => {
    expect(clubSignInDestination('/for-clubs/login', account([]))).toBeNull();
    expect(clubSignInDestination('//evil.example', account([role('a', { isOwner: true })]))).toBe('/manage/a');
  });
});

describe('a club waiting for a confirmed email', () => {
  const draft = { name: 'Toa Payoh TT', address: '1 Lorong 1', slug: null, ownedMembershipIds: ['m-first'] };
  it('belongs to the account that typed it and holds no password', () => {
    const storage = memory();
    keepClubDraft('u1', draft, storage);
    expect(readClubDraft('u1', storage)).toEqual(draft);
    expect(readClubDraft('someone-else', storage)).toBeNull();
    expect([...storage.kept.values()].join()).not.toMatch(/password/u);
  });
  it('keeps the slug of a club already made, so trying again makes no second club', () => {
    const storage = memory();
    keepClubDraft('u1', { ...draft, slug: 'club' }, storage);
    expect(readClubDraft('u1', storage)?.slug).toBe('club');
    forgetClubDraft(storage);
    expect(readClubDraft('u1', storage)).toBeNull();
  });
  it('ignores what it cannot read', () => {
    expect(readClubDraft('u1', { getItem: () => '{not json' })).toBeNull();
    expect(readClubDraft('u1', { getItem: () => { throw new Error('blocked'); } })).toBeNull();
  });
  it('recognises a club created in another tab while the draft waited', () => {
    const first = role('first', { isOwner: true });
    const staff = role('staff', { permissions: ['BOOKINGS'] });
    const newClub = role('new', { isOwner: true, status: 'DRAFT' });
    const ownedMembershipIds = ownedClubMembershipIds(account([first, staff]));
    expect(ownedMembershipIds).toEqual(['m-first']);
    expect(clubCreatedSinceDraft(account([newClub]), { ...draft, ownedMembershipIds: [] })).toBe(newClub);
    expect(clubCreatedSinceDraft(account([first, staff]), { ...draft, ownedMembershipIds })).toBeNull();
    expect(clubCreatedSinceDraft(account([first, staff, newClub]), { ...draft, ownedMembershipIds })).toBe(newClub);
    expect(clubCreatedSinceDraft(account([first, staff, newClub]), { ...draft, slug: newClub.slug })).toBeNull();
    expect(clubCreatedSinceDraft(account([first, staff, newClub]), null)).toBeNull();
  });
  it('recovers an older draft without an ownership snapshot', () => {
    const storage = memory();
    storage.setItem('courtly:club-draft', JSON.stringify({ userId: 'u1', name: draft.name, address: draft.address, slug: null }));
    const kept = readClubDraft('u1', storage);
    expect(kept?.ownedMembershipIds).toBeNull();
    const newClub = role('new', { isOwner: true, status: 'DRAFT' });
    expect(clubCreatedSinceDraft(account([newClub]), kept)).toBe(newClub);
    expect(clubCreatedSinceDraft(account([]), kept)).toBeNull();
  });
});

describe('the sign-up fields both sign-ups share', () => {
  const values = { name: 'Nadia', email: 'nadia@example.com', phone: '+65 8123 4567', password: 'courtly-journey' };
  it('accepts a complete form and refuses each missing answer in order', () => {
    expect(signupErrors(values, true)).toEqual({});
    expect(Object.keys(signupErrors({ name: '', email: 'x', phone: '12', password: 'short' }, false))).toEqual(['name', 'email', 'phone', 'password', 'accepted']);
  });
  it('sends trimmed answers with the policy versions shown', () => {
    const input = signupInput({ ...values, name: ' Nadia ', email: ' nadia@example.com ' });
    expect(input).toMatchObject({ name: 'Nadia', email: 'nadia@example.com', password: 'courtly-journey', accepted: true });
    expect(input.termsVersion).toBeTruthy();
  });
});
