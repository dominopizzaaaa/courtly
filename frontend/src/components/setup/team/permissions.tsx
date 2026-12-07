'use client';

import { CheckRow } from '@/components/ui/form';
import type { ClubPermission, MyClubRole } from '@/lib/contract';

/** What each kind of access means, the way a club owner would say it. */
export const permissionCopy: Array<{ value: ClubPermission; label: string; hint: string }> = [
  { value: 'BOOKINGS', label: 'Bookings', hint: 'Book, move, cancel and block tables for anyone, and take attendance' },
  { value: 'PLAYERS', label: 'Players and credits', hint: 'See players, sell credits at the counter and change credits' },
  { value: 'CATALOGUE', label: 'Tables, classes and prices', hint: 'Change outlets, the map, prices, classes, credit top-ups and memberships' },
  { value: 'MONEY', label: 'Money', hint: 'See sales, give refunds, pay coaches and connect Stripe' },
  { value: 'SETTINGS', label: 'Club page and rules', hint: 'Change the club’s page, booking rules and business details' },
  { value: 'TEAM', label: 'Coaches and staff', hint: 'Invite people and change what others can do. Only the owner can give this' },
];
export const permissionLabel = (permission: ClubPermission) => permissionCopy.find(item => item.value === permission)!.label;
export function roleSummary({ isOwner = false, isCoach, permissions }: { isOwner?: boolean; isCoach: boolean; permissions: ClubPermission[] }) {
  if (isOwner) return isCoach ? 'Owner and coach' : 'Owner';
  const access = permissionCopy.filter(item => permissions.includes(item.value)).map(item => item.label.toLowerCase()).join(', ');
  return [isCoach && 'Coach', access && `${isCoach ? 'Also: ' : 'Staff: '}${access}`].filter(Boolean).join('. ') || 'No role';
}

/** Tick boxes for a role. People can only give what they have themselves. */
export function RoleFields({ me, value, onChange }: { me: MyClubRole; value: { isCoach: boolean; permissions: ClubPermission[] }; onChange: (value: { isCoach: boolean; permissions: ClubPermission[] }) => void }) {
  const mayGive = (permission: ClubPermission) => me.isOwner || (permission !== 'TEAM' && me.permissions.includes(permission));
  return <div className="space-y-5">
    <CheckRow label="Coach" hint="Teaches classes or 1-1, has a card on your page, and sees their own sessions and pay" checked={value.isCoach} onChange={event => onChange({ ...value, isCoach: event.target.checked })} />
    <fieldset><legend className="text-sm font-semibold">Also let them manage</legend><div className="mt-3 space-y-3">{permissionCopy.map(item => <CheckRow key={item.value} label={item.label} hint={item.hint} checked={value.permissions.includes(item.value)} disabled={!mayGive(item.value)}
      onChange={event => onChange({ ...value, permissions: event.target.checked ? [...value.permissions, item.value] : value.permissions.filter(other => other !== item.value) })} />)}</div></fieldset>
  </div>;
}
