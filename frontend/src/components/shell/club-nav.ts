import { Banknote, CalendarDays, CreditCard, GraduationCap, LayoutDashboard, Map, Package, Radio, ReceiptText, Settings, UserCog, UserRound, Users, Wallet } from 'lucide-react';
import type { ClubPermission, ClubStatus, MyClubRole } from '@/lib/contract';

export type ClubNavItem = { path: string; label: string; icon: typeof Map; needs?: ClubPermission[]; coach?: boolean };
/** Every club tool, and who sees it in the menu and may open its page. `needs` is any one of the permissions;
 * `coach` also shows it to coaches. No `needs` means everyone on the team. */
export const groups: Array<{ label: string; items: ClubNavItem[] }> = [
  { label: 'Every day', items: [
    { path: '', label: 'Today', icon: LayoutDashboard },
    { path: '/live', label: 'Tables now', icon: Radio, needs: ['BOOKINGS'] },
    { path: '/calendar', label: 'Calendar', icon: CalendarDays },
    { path: '/players', label: 'Players', icon: Users, needs: ['PLAYERS'] },
    { path: '/my-pay', label: 'My pay', icon: Banknote, needs: [], coach: true },
    { path: '/my-coach-page', label: 'My coach page', icon: UserRound, needs: [], coach: true },
  ] },
  { label: 'Money', items: [
    { path: '/orders', label: 'Sales', icon: ReceiptText, needs: ['MONEY'] },
    { path: '/coach-pay', label: 'Coach pay', icon: Wallet, needs: ['MONEY'] },
    { path: '/payments', label: 'Online payment', icon: CreditCard, needs: ['MONEY'] },
  ] },
  { label: 'Set up', items: [
    { path: '/tables', label: 'Outlets and tables', icon: Map, needs: ['CATALOGUE'] },
    { path: '/classes', label: 'Classes and 1-1', icon: GraduationCap, needs: ['CATALOGUE'] },
    { path: '/top-ups', label: 'Credit top-ups and memberships', icon: Package, needs: ['CATALOGUE'] },
    { path: '/team', label: 'Coaches and staff', icon: UserCog, needs: ['TEAM'] },
    { path: '/settings', label: 'Club page and rules', icon: Settings, needs: ['SETTINGS'] },
  ] },
];
export const visible = (role: MyClubRole, item: ClubNavItem) => !item.needs || (item.coach && role.isCoach) || item.needs.some(permission => role.permissions.includes(permission));
/** The menu this role sees: empty groups left out. */
export const groupsFor = (role: MyClubRole) => groups.map(group => ({ ...group, items: group.items.filter(item => visible(role, item)) })).filter(group => group.items.length > 0);

/** The tools a phone keeps in its bottom bar, in this order; everything else is under More. */
const dailyPaths = ['', '/calendar', '/live', '/players'];
export const dailyTabs = (role: MyClubRole) => dailyPaths.map(path => groups[0]!.items.find(item => item.path === path)!).filter(item => visible(role, item));

/** Which menu item an address belongs to, if any. `base` is `/manage/<slug>`. */
export const isAt = (pathname: string, base: string, path: string) => (path ? pathname === base + path || pathname.startsWith(`${base}${path}/`) : pathname === base);
export const itemAt = (pathname: string, base: string) => groups.flatMap(group => group.items).find(item => isAt(pathname, base, item.path));

export const statusWord = (status: ClubStatus) => (status === 'LIVE' ? 'Live' : status === 'SUSPENDED' ? 'Hidden' : 'Not public yet');
export const statusTone = (status: ClubStatus): 'success' | 'danger' | 'warning' => (status === 'LIVE' ? 'success' : status === 'SUSPENDED' ? 'danger' : 'warning');
export const roleWord = (club: MyClubRole) => (club.isOwner ? 'Owner' : club.permissions.length ? (club.isCoach ? 'Coach and staff' : 'Staff') : 'Coach');
