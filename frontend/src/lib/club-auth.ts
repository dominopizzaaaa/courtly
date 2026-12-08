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
