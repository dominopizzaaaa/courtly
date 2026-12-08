import { describe, expect, it } from 'vitest';
import { dailyTabs, groupsFor, isAt, itemAt, roleWord, statusWord } from '../src/components/shell/club-nav';
import type { MyClubRole } from '../src/lib/contract';

const role = (over: Partial<MyClubRole>): MyClubRole => ({ slug: 'club', name: 'Club', logoUrl: null, status: 'LIVE', memberId: 'm', isOwner: false, isCoach: false, permissions: [], ...over });
const owner = role({ isOwner: true, permissions: ['BOOKINGS', 'PLAYERS', 'MONEY', 'CATALOGUE', 'TEAM', 'SETTINGS'] });

describe('club tools menu', () => {
  it('keeps the daily tools a phone shows at the bottom, in order, for what the role may open', () => {
    expect(dailyTabs(owner).map(item => item.label)).toEqual(['Today', 'Calendar', 'Tables now', 'Players']);
    expect(dailyTabs(role({ permissions: ['MONEY'] })).map(item => item.label)).toEqual(['Today', 'Calendar']);
  });

  it('leaves out groups with nothing the role may open', () => {
    expect(groupsFor(role({ permissions: ['BOOKINGS'] })).map(group => group.label)).toEqual(['Every day']);
    expect(groupsFor(owner).map(group => group.label)).toEqual(['Every day', 'Money', 'Set up']);
    expect(groupsFor(role({ permissions: ['BOOKINGS'], isCoach: true }))[0]!.items.map(item => item.label)).toContain('My pay');
  });

  it('finds the menu item an address belongs to', () => {
    const base = '/manage/club';
    expect(itemAt(base, base)?.label).toBe('Today');
    expect(itemAt(`${base}/players/abc`, base)?.label).toBe('Players');
    expect(isAt(`${base}/livestream`, base, '/live')).toBe(false);
    expect(itemAt(`${base}/unknown`, base)).toBeUndefined();
  });

  it('says in words whether players can see the club and who the person is there', () => {
    expect(['LIVE', 'DRAFT', 'PENDING', 'SUSPENDED'].map(status => statusWord(status as MyClubRole['status']))).toEqual(['Live', 'Not public yet', 'Not public yet', 'Hidden']);
    expect([owner, role({ permissions: ['MONEY'] }), role({ permissions: ['MONEY'], isCoach: true }), role({ isCoach: true })].map(roleWord)).toEqual(['Owner', 'Staff', 'Coach and staff', 'Coach']);
  });
});
