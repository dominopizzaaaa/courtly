import { signInReturnPath } from './account-security';
import type { Me } from './contract';
import { clubWorkspaceHref, runsAClub } from './session';

/**
 * Where club sign-in sends someone: what they were doing, else their club's
 * workspace. Null for an account that runs no club yet: the page says so
 * instead of dropping them on the player site.
 */
export function clubSignInDestination(next: string | null | undefined, me: Me): string | null {
  return signInReturnPath(next) ?? (runsAClub(me) ? clubWorkspaceHref(me) : null);
}

/**
 * A club typed before the email was confirmed, kept in this tab only so that one
 * press finishes it after the emailed link. It belongs to one account: anyone
 * else signed in on this tab never sees it. Never holds a password.
 */
export type ClubDraft = { name: string; address: string; slug: string | null };
const draftKey = 'courtly:club-draft';
type Keep = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const tabStorage = (): Keep | null => { try { return typeof window === 'undefined' ? null : window.sessionStorage; } catch { return null; } };

export function keepClubDraft(userId: string, draft: ClubDraft, storage = tabStorage()) {
  try { storage?.setItem(draftKey, JSON.stringify({ userId, name: draft.name, address: draft.address, slug: draft.slug })); } catch { /* Storage can be unavailable. */ }
}
export function readClubDraft(userId: string, storage: Pick<Storage, 'getItem'> | null = tabStorage()): ClubDraft | null {
  try {
    const kept = JSON.parse(storage?.getItem(draftKey) ?? 'null') as Record<string, unknown> | null;
    if (!kept || kept.userId !== userId || typeof kept.name !== 'string' || typeof kept.address !== 'string') return null;
    return { name: kept.name, address: kept.address, slug: typeof kept.slug === 'string' && kept.slug ? kept.slug : null };
  } catch { return null; }
}
export function forgetClubDraft(storage = tabStorage()) {
  try { storage?.removeItem(draftKey); } catch { /* Storage can be unavailable. */ }
}
