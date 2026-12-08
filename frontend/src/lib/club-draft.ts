import type { Me } from './contract';

/** A club typed before email confirmation, kept in this tab for the same account. Never holds a password. */
export type ClubDraft = { name: string; address: string; slug: string | null; ownedMembershipIds: string[] | null };
const draftKey = 'courtly:club-draft';
type Keep = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const tabStorage = (): Keep | null => { try { return typeof window === 'undefined' ? null : window.sessionStorage; } catch { return null; } };

export function keepClubDraft(userId: string, { name, address, slug, ownedMembershipIds }: ClubDraft, storage = tabStorage()) {
  try { storage?.setItem(draftKey, JSON.stringify({ userId, name, address, slug, ownedMembershipIds })); } catch { /* Storage can be unavailable. */ }
}
export function readClubDraft(userId: string, storage: Pick<Storage, 'getItem'> | null = tabStorage()): ClubDraft | null {
  try {
    const kept = JSON.parse(storage?.getItem(draftKey) ?? 'null') as Record<string, unknown> | null;
    if (!kept || kept.userId !== userId || typeof kept.name !== 'string' || typeof kept.address !== 'string') return null;
    const owned = kept.ownedMembershipIds;
    return {
      name: kept.name, address: kept.address, slug: typeof kept.slug === 'string' && kept.slug ? kept.slug : null,
      ownedMembershipIds: Array.isArray(owned) && owned.every(id => typeof id === 'string') ? owned : null,
    };
  } catch { return null; }
}
export function forgetClubDraft(storage = tabStorage()) {
  try { storage?.removeItem(draftKey); } catch { /* Storage can be unavailable. */ }
}

export const ownedClubMembershipIds = (me: Me) => me.clubs.filter(club => club.isOwner).map(club => club.memberId);

/** Look for a club made elsewhere while this draft waited. Older drafts have no
 * ownership history, so open an owned club if one already exists. */
export function clubCreatedSinceDraft(me: Me, draft: ClubDraft | null) {
  if (!draft || draft.slug) return null;
  return me.clubs.find(club => club.isOwner && !draft.ownedMembershipIds?.includes(club.memberId)) ?? null;
}
