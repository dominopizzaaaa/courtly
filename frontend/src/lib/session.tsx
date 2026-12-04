'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError } from './api';
import { loadMe, logoutAccount } from './account-api';
import type { ClubPermission, Me, MyClubRole } from './contract';

type Session = {
  /** undefined while loading, null when signed out. */
  me: Me | null | undefined;
  setMe: (me: Me | null) => void; refresh: () => Promise<void>; signOut: () => Promise<void>;
};
const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    try { setMe(await loadMe()); }
    // An outage is not a sign-out: keep whoever was there.
    catch (cause) { setMe(current => cause instanceof ApiError && cause.status === 401 ? null : current ?? null); }
  }, []);
  const signOut = useCallback(async () => { await logoutAccount(); setMe(null); window.location.assign('/'); }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <SessionContext.Provider value={useMemo(() => ({ me, setMe, refresh, signOut }), [me, refresh, signOut])}>{children}</SessionContext.Provider>;
}
export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('SessionProvider is missing');
  return session;
}
/** What the screen may offer. The API decides again on every request. */
export const may = (role: MyClubRole, ...permissions: ClubPermission[]) => permissions.some(permission => role.permissions.includes(permission));
