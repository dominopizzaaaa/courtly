import { isRecentAuthRequired } from './account-security';
import { requestRecentAuthentication } from './recent-auth-coordinator';
import { askToSignIn } from './sign-in-coordinator';
import { watchPage } from './still-here';

/**
 * The only way the browser talks to the API. It sends the session, limits how
 * long a request may hang, asks for the password again when a sensitive action
 * needs it, asks to sign in again when the session has ended, and turns every
 * failure into a sentence a person can act on.
 */

export class ApiError extends Error {
  constructor(message: string, public status: number, public details?: unknown) { super(message); }
}

export const serviceUnavailableMessage = 'Courtly is temporarily unavailable. Please try again in a few minutes.';
export const offlineMessage = 'You’re offline. Check your connection and try again.';
export const readTimeoutMessage = 'Courtly is taking too long to respond. Check your connection and try again.';
export const unknownWriteMessage = 'Courtly is temporarily unavailable, so we don’t know if that went through. Check whether it was saved before you try again.';

// Reads can be repeated freely, so they give up first. A write waits past the
// server's own 30-second transaction limit: giving up while it may still commit
// would leave more people unsure whether their change was saved.
export const readTimeoutMs = 30_000;
export const writeTimeoutMs = 60_000;

const isJson = (response: Response) => response.headers.get('content-type')?.includes('application/json') ?? false;
const isRead = (options: RequestInit) => /^(GET|HEAD)$/iu.test(options.method ?? 'GET');
// Signing in or out twice is harmless, and a quote or a preview saves nothing,
// so those never need a "was it saved?" check.
const repeatableWrites = /^\/(?:auth\/(?:login|logout)|account\/security\/recent-auth|clubs\/[^/]+\/(?:quote|manage\/bookings\/preview))$/u;
const isRepeatable = (path: string, options: RequestInit) => isRead(options) || repeatableWrites.test(path);
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
// Status 502/504 rather than 0, because callers that keep a checkout key after
// an unclear result decide that with `status >= 500`.
const unansweredError = (path: string, options: RequestInit, timedOut: boolean) => new ApiError(
  !isRepeatable(path, options) ? unknownWriteMessage : timedOut ? readTimeoutMessage : isOffline() ? offlineMessage : serviceUnavailableMessage,
  timedOut ? 504 : 502,
);

/**
 * Send one request and read its body within one time limit.
 *
 * A caller's own abort is rethrown untouched, so cancelled loads stay silent.
 */
async function sendOnce<T>(path: string, options: RequestInit, read: (response: Response) => Promise<T>): Promise<{ response: Response; body: T }> {
  // Nothing was sent, so nothing can have been saved.
  if (!isRepeatable(path, options) && isOffline()) throw new ApiError(offlineMessage, 502);
  const controller = new AbortController();
  const caller = options.signal;
  const forwardAbort = () => controller.abort(caller?.reason);
  if (caller?.aborted) forwardAbort();
  else caller?.addEventListener('abort', forwardAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, isRead(options) ? readTimeoutMs : writeTimeoutMs);
  try {
    const response = await fetch(`/api${path}`, {
      ...options, headers: { 'Content-Type': 'application/json', ...options.headers }, credentials: 'include', signal: controller.signal,
    });
    return { response, body: await read(response) };
  } catch (cause) {
    if (caller?.aborted) throw cause;
    // Anything else here is a dropped connection, the time limit, or a body cut short.
    throw unansweredError(path, options, timedOut);
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', forwardAbort);
  }
}

/** A refused request did nothing, so after signing in again it can be sent as it
 * was. Not when someone else signed in, and nothing is changed from a tab that
 * merely noticed a sign-in elsewhere. The session check itself never asks. */
async function maySendAgain(path: string, options: RequestInit, result: { response: Response; body: unknown }) {
  if (result.response.status !== 401 || (path === '/auth/me' && isRead(options)) || (result.body as { code?: unknown } | undefined)?.code !== 'SIGNED_OUT') return false;
  const how = await askToSignIn();
  if (how === 'someone-else') throw new ApiError('You’re signed in as someone else now, so this was not sent.', 401);
  if (how === 'elsewhere' && !isRead(options)) throw new ApiError('You’re signed in again. Press the button once more to go on.', 401);
  return how !== null;
}

/** The time limit covers each attempt, never the wait for someone to sign in or confirm their identity. */
async function apiFetch<T>(path: string, options: RequestInit, read: (response: Response) => Promise<T>): Promise<{ response: Response; body: T }> {
  const page = watchPage();
  // A read may go on: it only shows something. A change belongs to the page it was made on.
  const mayGoOn = () => { if (!isRead(options) && !page.stillHere()) throw new ApiError('You left that page, so nothing was sent.', 401); };
  try {
    let result = await sendOnce(path, options, read);
    let askedToSignIn = false;
    let askedWho = false;
    for (;;) {
      if (!askedToSignIn && await maySendAgain(path, options, result)) askedToSignIn = true;
      else if (!askedWho && path !== '/account/security/recent-auth' && result.response.status === 428
        && isRecentAuthRequired({ status: 428, details: result.body }) && await requestRecentAuthentication()) askedWho = true;
      else return result;
      mayGoOn();
      result = await sendOnce(path, options, read);
    }
  } finally { page.stop(); }
}

/**
 * Turn a failed response into the sentence a person should read.
 *
 * Courtly's API always answers a failure with a JSON `error` sentence. Anything
 * else came from something in front of it: a gateway page, or the host saying
 * that no application is running. That answer says nothing about the request,
 * so its 404 must not be read as "this club or booking does not exist".
 */
export function failedResponseError(status: number, body: unknown, path = '', options: RequestInit = {}): ApiError {
  const sentence = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
  if (typeof sentence !== 'string' || !sentence) {
    if (!isRepeatable(path, options) && (status === 502 || status === 504)) return new ApiError(unknownWriteMessage, status, body);
    return new ApiError(serviceUnavailableMessage, status === 404 ? 502 : status, body);
  }
  // The API's 500 is always its generic catch-all. Its 502 and 503 sentences are
  // deliberate, for example when Google Calendar is switched off.
  return new ApiError(status === 500 ? serviceUnavailableMessage : sentence, status, body);
}

export async function api<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const { response, body } = await apiFetch<unknown>(path, options, async response => isJson(response) ? response.json() : undefined);
  if (!response.ok || !isJson(response)) throw failedResponseError(response.status, body, path, options);
  return body as T;
}
export async function downloadFile(path: string, defaultFilename: string) {
  const { response, body } = await apiFetch<unknown>(path, {}, async response =>
    response.ok ? response.blob() : isJson(response) ? response.json() : undefined);
  if (!response.ok) throw failedResponseError(response.status, body);
  const disposition = response.headers.get('content-disposition') || '';
  return { blob: body as Blob, filename: /filename="?([^";]+)"?/iu.exec(disposition)?.[1] || defaultFilename };
}

export const apiPost = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const apiPatch = <T>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
export const apiPut = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body: JSON.stringify(body) });
export const apiDelete = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'DELETE', body: JSON.stringify(body) });

/** Query string from the values that are set. */
export function query(values: Record<string, string | number | boolean | null | undefined>) {
  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== null && value !== '') parameters.set(key, String(value));
  return parameters.size ? `?${parameters}` : '';
}
/** The API's `code` for a failure, when it gave one. */
export const errorCode = (error: unknown) => error instanceof ApiError && error.details && typeof error.details === 'object'
  ? (error.details as { code?: string }).code : undefined;
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : serviceUnavailableMessage;
