import type { LoginInput, Me, MfaRequired, RegisterInput, UpdateMeInput } from './contract';
import { api, apiPatch, apiPost, query as filteredQuery } from './api';
import { forgetGuest } from './booking/guest';
import { forgetClubDraft } from './club-draft';
import { forgetClubWaitsForEmail } from './email-verification';
import type {
  AccountSecurity, AccountSecuritySession, AdminPrivacyRequest, CalendarConnectionStatus, CalendarPreferences, MfaMethod, NotificationPreferences,
  PrivacyOperatorUpdate, PrivacyRequest, PrivacyRequestEventPage, PrivacyRequestInput, PrivacyRequestPage, RecentAuthentication, TotpEnrollment,
} from './account-types';

export const loadMe = () => api<Me>('/auth/me');
export const registerAccount = (values: RegisterInput) => apiPost<Me>('/auth/register', values);
export const loginAccount = (values: LoginInput) => apiPost<Me | MfaRequired>('/auth/login', values);
export const isMfaRequired = (value: Me | MfaRequired): value is MfaRequired => 'mfaRequired' in value;
export const updateMe = (values: UpdateMeInput) => apiPatch<Me>('/auth/me', values);
export function forgetSignedOutDrafts(userId?: string) {
  forgetGuest();
  forgetClubDraft();
  forgetClubWaitsForEmail(userId);
}
export const logoutAccount = () => apiPost<{ ok: true }>('/auth/logout').then(done => { forgetSignedOutDrafts(); return done; });
export const loadNotificationPreferences = () => api<NotificationPreferences>('/me/notifications/preferences');
export const saveNotificationPreferences = (values: NotificationPreferences) => api<NotificationPreferences>('/me/notifications/preferences', { method: 'PUT', body: JSON.stringify(values) });
export const verifyAccountEmail = (token: string) =>
  api<{ ok: true; verifiedAt: string }>('/auth/verify-email', {
    method: 'POST', body: JSON.stringify({ token }),
  });
export const resendAccountEmailVerification = () =>
  api<{ ok: true; emailQueued: boolean; alreadyVerified: boolean; expiresAt?: string | null }>(
    '/auth/email-verification/resend', { method: 'POST', body: JSON.stringify({}) },
  );
/** Assumes email works unless the API says otherwise: the form then explains itself. */
export async function isAccountEmailAvailable(): Promise<boolean> {
  try { return (await api<{ accountEmailAvailable?: boolean }>('/public/compliance')).accountEmailAvailable !== false; }
  catch { return true; }
}

export const requestPasswordReset = (email: string) =>
  api<{ ok: true }>('/auth/password-reset/request', { method: 'POST', body: JSON.stringify({ email }) });
export const resetAccountPassword = (token: string, newPassword: string) =>
  api<{ ok: true }>('/auth/password-reset/confirm', { method: 'POST', body: JSON.stringify({ token, password: newPassword }) }).then(done => { forgetSignedOutDrafts(); return done; });
export const completeMfaLogin = (challengeId: string, method: MfaMethod, code: string) => apiPost<Me>('/auth/mfa/challenge', { challengeId, method, code });
export const confirmAccountEmailChange = (token: string) =>
  api<{ ok: true; email: string }>('/auth/email-change/confirm', {
    method: 'POST', body: JSON.stringify({ token }),
  }).then(done => { forgetSignedOutDrafts(); return done; });
type AccountSecuritySummaryWire = Omit<AccountSecurity, 'sessions' | 'recentAuth'> & {
  sessions?: AccountSecuritySession[] | number; currentSessionId?: string; recentAuth?: RecentAuthentication; recentAuthUntil?: string | null;
  mfa: AccountSecurity['mfa'] & { enabledAt?: string | null };
};
export async function loadAccountSecurity(): Promise<AccountSecurity> {
  const summary = await api<AccountSecuritySummaryWire>('/account/security');
  const sessions = Array.isArray(summary.sessions)
    ? summary.sessions
    : (await loadAccountSecuritySessions()).sessions;
  return {
    email: summary.email, emailVerified: summary.emailVerified, sessions,
    mfa: {
      enabled: summary.mfa.enabled,
      verifiedAt: summary.mfa.verifiedAt ?? summary.mfa.enabledAt ?? null,
      recoveryCodesRemaining: summary.mfa.recoveryCodesRemaining,
    },
    recentAuth: summary.recentAuth ?? {
      authenticatedAt: null, expiresAt: summary.recentAuthUntil ?? null,
    },
  };
}
export const requestAccountEmailChange = (email: string) =>
  api<{ ok: true; expiresAt: string }>('/account/security/email-change', {
    method: 'POST', body: JSON.stringify({ email }),
  });
export const startTotpEnrollment = () =>
  api<TotpEnrollment>('/account/security/mfa/enrollment', { method: 'POST', body: JSON.stringify({}) });
export const confirmTotpEnrollment = (enrollmentId: string, code: string) =>
  api<{ ok: true; recoveryCodes: string[] }>('/account/security/mfa/enable', {
    method: 'POST', body: JSON.stringify({ enrollmentId, code }),
  });
export const disableAccountMfa = () =>
  api<{ ok: true }>('/account/security/mfa', { method: 'DELETE', body: JSON.stringify({}) });
export const regenerateMfaRecoveryCodes = () =>
  api<{ recoveryCodes: string[] }>('/account/security/mfa/recovery-codes', {
    method: 'POST', body: JSON.stringify({}),
  });
export const loadAccountSecuritySessions = () =>
  api<{ sessions: AccountSecuritySession[] }>('/account/security/sessions');
export const revokeAccountSecuritySession = (id: string) =>
  api<{ ok: true }>(`/account/security/sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE', body: JSON.stringify({}),
  });
export const revokeOtherAccountSecuritySessions = () =>
  api<{ ok: true }>('/account/security/sessions/revoke-others', {
    method: 'POST', body: JSON.stringify({}),
  });
export async function reauthenticateAccount(values: { password: string; method?: MfaMethod; code?: string }) {
  const result = await api<{ ok: true; recentAuth?: RecentAuthentication; recentAuthUntil?: string }>('/account/security/recent-auth', {
    method: 'POST', body: JSON.stringify(values),
  });
  return { ...result, recentAuth: result.recentAuth ?? { authenticatedAt: new Date().toISOString(), expiresAt: result.recentAuthUntil ?? null } };
}
export const loadPrivacyRequests = (filters: { cursor?: string; limit?: number } = {}) =>
  api<PrivacyRequestPage>(`/privacy/requests${filteredQuery(filters)}`);
export const createPrivacyRequest = (values: PrivacyRequestInput) =>
  api<{ request: PrivacyRequest }>('/privacy/requests', { method: 'POST', body: JSON.stringify(values) });
export const cancelPrivacyRequest = (id: string) =>
  api<{ request: PrivacyRequest }>(`/privacy/requests/${encodeURIComponent(id)}/cancel`, {
    method: 'POST', body: JSON.stringify({}),
  });

type CalendarConnectionWire = {
  configured?: boolean | null; eligible?: boolean | null; provider?: CalendarConnectionStatus['provider'];
  state?: CalendarConnectionStatus['state'] | null; connected?: boolean | null; email?: string | null; calendarName?: string | null;
  syncEnabled?: boolean | null; busyCheckEnabled?: boolean | null; connectedAt?: string | null;
  lastSyncedAt?: string | null; lastBusyAt?: string | null; busyCacheExpiresAt?: string | null; error?: string | null;
};

export function normalizeCalendarConnection(value: CalendarConnectionWire | null | undefined): CalendarConnectionStatus {
  return {
    configured: value?.configured ?? false,
    eligible: value?.eligible ?? false,
    provider: value?.provider ?? null,
    state: value?.state ?? 'DISCONNECTED',
    connected: value?.connected ?? false,
    email: value?.email ?? null,
    calendarName: value?.calendarName ?? null,
    syncEnabled: value?.syncEnabled ?? false,
    busyCheckEnabled: value?.busyCheckEnabled ?? false,
    connectedAt: value?.connectedAt ?? null,
    lastSyncedAt: value?.lastSyncedAt ?? null,
    lastBusyAt: value?.lastBusyAt ?? null,
    busyCacheExpiresAt: value?.busyCacheExpiresAt ?? null,
    error: value?.error ?? null,
  };
}

export async function loadCalendarConnection(): Promise<CalendarConnectionStatus> {
  return normalizeCalendarConnection(await api<CalendarConnectionWire | null>('/calendar/connection'));
}
export const beginGoogleCalendarConnection = () =>
  api<{ authorizationUrl: string }>('/calendar/google/connect', { method: 'POST', body: JSON.stringify({ returnTo: '/account' }) });
export async function updateCalendarConnection(values: Partial<CalendarPreferences>): Promise<CalendarConnectionStatus> {
  return normalizeCalendarConnection(await api<CalendarConnectionWire>('/calendar/connection', { method: 'PATCH', body: JSON.stringify(values) }));
}
export async function syncGoogleCalendar(): Promise<CalendarConnectionStatus> {
  return normalizeCalendarConnection(await api<CalendarConnectionWire>('/calendar/sync', { method: 'POST', body: JSON.stringify({}) }));
}
export async function disconnectGoogleCalendar(): Promise<CalendarConnectionStatus | null> {
  const value = await api<CalendarConnectionWire | ({ ok: true; status?: CalendarConnectionWire | null } & CalendarConnectionWire) | null>('/calendar/connection', { method: 'DELETE', body: JSON.stringify({}) });
  if (!value) return null;
  if (!('ok' in value) || !value.ok) return normalizeCalendarConnection(value);
  if (value.status) return normalizeCalendarConnection(value.status);
  const hasInlineStatus = Object.keys(value).some(key => key !== 'ok' && key !== 'status');
  return hasInlineStatus ? normalizeCalendarConnection(value) : null;
}

const privacyOperatorHeaders = { 'X-Courtly-Privacy-Operator': '1' };
export const loadAdminPrivacyRequests = (filters: { status?: string; overdue?: boolean; limit?: number; cursor?: string } = {}) =>
  api<PrivacyRequestPage<AdminPrivacyRequest>>(`/admin/privacy-requests${filteredQuery({
    status: filters.status, overdue: filters.overdue === undefined ? undefined : String(filters.overdue), limit: filters.limit, cursor: filters.cursor,
  })}`, { headers: privacyOperatorHeaders });
export const updateAdminPrivacyRequest = (id: string, update: PrivacyOperatorUpdate) =>
  api<{ request: PrivacyRequest }>(`/admin/privacy-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH', headers: privacyOperatorHeaders, body: JSON.stringify(update),
  });
export const loadAdminPrivacyRequestEvents = (id: string, filters: { limit?: number; cursor?: string } = {}) =>
  api<PrivacyRequestEventPage>(`/admin/privacy-requests/${encodeURIComponent(id)}/events${filteredQuery(filters)}`, {
    headers: privacyOperatorHeaders,
  });

