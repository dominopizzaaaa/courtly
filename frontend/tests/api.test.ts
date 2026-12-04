import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError, api, readTimeoutMessage, readTimeoutMs, offlineMessage, serviceUnavailableMessage, unknownWriteMessage, writeTimeoutMs,
} from '../src/lib/api';
import { registerRecentAuthHandler } from '../src/lib/recent-auth-coordinator';
import { finishSignIn, registerSignInPrompt } from '../src/lib/sign-in-coordinator';

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];

function respond(body: unknown, init: { status?: number; contentType?: string | null } = {}) {
  const contentType = init.contentType === undefined ? 'application/json' : init.contentType;
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, requestInit: RequestInit = {}) => {
    calls.push({ url, init: requestInit });
    return {
      ok: (init.status ?? 200) < 400,
      status: init.status ?? 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
      json: async () => body,
    };
  }));
}

function respondSequence(bodies: unknown[]) {
  let index = 0;
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, requestInit: RequestInit = {}) => {
    calls.push({ url, init: requestInit });
    const body = bodies[index++];
    return {
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => body,
    };
  }));
}

function respondResults(results: Array<{ body: unknown; status?: number }>) {
  let index = 0;
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, requestInit: RequestInit = {}) => {
    calls.push({ url, init: requestInit });
    const result = results[index++];
    return {
      ok: (result.status ?? 200) < 400,
      status: result.status ?? 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => result.body,
    };
  }));
}

beforeEach(() => { calls = []; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('api', () => {
  it('sends JSON with credentials to the /api prefix', async () => {
    respond({ ok: true });
    await api('/health');
    expect(calls[0].url).toBe('/api/health');
    expect(calls[0].init.credentials).toBe('include');
    expect((calls[0].init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('surfaces the server sentence and status for a rejected request', async () => {
    respond({ error: 'Cancellation requires 24 hours notice.' }, { status: 400 });
    await expect(api('/bookings')).rejects.toMatchObject({
      message: 'Cancellation requires 24 hours notice.',
      status: 400,
    });
  });

  it('carries conflict details through so the caller can list the clashes', async () => {
    respond({ error: 'Unavailable', conflicts: [{ date: '2026-03-01', reason: 'Coach is booked elsewhere' }] }, { status: 409 });
    const failure = await api('/bookings').catch(error => error as ApiError);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).details).toMatchObject({ conflicts: [{ reason: 'Coach is booked elsewhere' }] });
  });

  // A proxy or gateway that returns HTML must not reach `response.json()` and
  // surface a parser error to the person booking a lesson.
  it('turns a non-JSON response into a service-unavailable sentence', async () => {
    respond('<html>502</html>', { status: 502, contentType: 'text/html' });
    await expect(api('/workspace')).rejects.toMatchObject({
      message: serviceUnavailableMessage,
      status: 502,
    });
  });

  // What Railway's edge answers when no application is running.
  const hostNotFound = { status: 'error', code: 404, message: 'Application not found' };

  it('reads a host reply without an error sentence as an outage, never as a missing record', async () => {
    respond(hostNotFound, { status: 404 });
    await expect(api('/public/baseline')).rejects.toMatchObject({ message: serviceUnavailableMessage, status: 502, details: hostNotFound });
  });

  it('keeps a real 404 and the deliberate sentences of a 503', async () => {
    respond({ error: 'Club not found' }, { status: 404 });
    await expect(api('/public/missing')).rejects.toMatchObject({ message: 'Club not found', status: 404 });
    respond({ error: 'Google Calendar is not configured on this server' }, { status: 503 });
    await expect(api('/calendar/sync', { method: 'POST' })).rejects.toMatchObject({ message: 'Google Calendar is not configured on this server', status: 503 });
  });

  it('replaces the server’s generic 500 sentence', async () => {
    respond({ error: 'An unexpected server error occurred. Please try again.' }, { status: 500 });
    await expect(api('/workspace')).rejects.toMatchObject({ message: serviceUnavailableMessage, status: 500 });
  });

  it('explains a dropped connection, and says a change may have been saved', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(api('/workspace')).rejects.toMatchObject({ message: serviceUnavailableMessage, status: 502 });
    await expect(api('/bookings', { method: 'POST', body: '{}' })).rejects.toMatchObject({ message: unknownWriteMessage, status: 502 });
    await expect(api('/auth/login', { method: 'POST', body: '{}' })).rejects.toMatchObject({ message: serviceUnavailableMessage });
  });

  it('never asks “was it saved?” when nothing could have been', async () => {
    const send = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    vi.stubGlobal('fetch', send);
    // Working out a price saves nothing.
    for (const path of ['/clubs/a-club/quote', '/clubs/a-club/manage/bookings/preview']) await expect(api(path, { method: 'POST', body: '{}' })).rejects.toMatchObject({ message: serviceUnavailableMessage });
    await expect(api('/clubs/a-club/bookings', { method: 'POST', body: '{}' })).rejects.toMatchObject({ message: unknownWriteMessage });
    vi.stubGlobal('navigator', { onLine: false });
    send.mockClear();
    await expect(api('/clubs/a-club/bookings', { method: 'POST', body: '{}' })).rejects.toMatchObject({ message: offlineMessage });
    expect(send).not.toHaveBeenCalled();
  });

  it('gives up on a slow read, and calls a slow write unknown rather than failed', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      })));
      const read = api('/workspace').catch(error => error as ApiError);
      const write = api('/bookings', { method: 'POST', body: '{}' }).catch(error => error as ApiError);
      await vi.advanceTimersByTimeAsync(readTimeoutMs);
      await expect(read).resolves.toMatchObject({ message: readTimeoutMessage, status: 504 });
      await vi.advanceTimersByTimeAsync(writeTimeoutMs - readTimeoutMs);
      await expect(write).resolves.toMatchObject({ message: unknownWriteMessage, status: 504 });
    } finally { vi.useRealTimers(); }
  });

  it('passes a caller’s own abort through untouched', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    })));
    const controller = new AbortController();
    const result = api('/staff', { signal: controller.signal }).catch(error => error as Error);
    controller.abort();
    const failure = await result;
    expect(failure).not.toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ name: 'AbortError' });
  });

  it('does not run the time limit while someone confirms their identity', async () => {
    vi.useFakeTimers();
    try {
      respondResults([
        { body: { error: 'Confirm your identity to continue', code: 'RECENT_AUTH_REQUIRED' }, status: 428 },
        { body: { ok: true } },
      ]);
      const unregister = registerRecentAuthHandler(() => new Promise(resolve => setTimeout(resolve, writeTimeoutMs * 3)));
      const result = api('/protected', { method: 'POST', body: '{}' });
      await vi.advanceTimersByTimeAsync(writeTimeoutMs * 3);
      await expect(result).resolves.toEqual({ ok: true });
      unregister();
    } finally { vi.useRealTimers(); }
  });

  describe('when the session has ended', () => {
    const ended = { body: { error: 'Please sign in to continue', code: 'SIGNED_OUT' }, status: 401 };
    const write = { method: 'POST', body: '{"guest":"Mei"}' };
    /** Answers the prompt once everything that was asked has been refused. */
    const asked = (how: Parameters<typeof finishSignIn>[0]) => {
      const prompt = vi.fn((asking: boolean) => { if (asking) setTimeout(() => finishSignIn(how), 5); });
      return { prompt, unregister: registerSignInPrompt(prompt) };
    };

    it('asks once for everything on the page, then sends each request again as it was', async () => {
      respondResults([ended, ended, ended, { body: 'a' }, { body: 'b' }, { body: 'c' }]);
      const { prompt, unregister } = asked('here');
      await expect(Promise.all([api('/me/wallets'), api('/clubs/a/bookings', write), api('/auth/me', { ...write, method: 'PATCH' })])).resolves.toEqual(['a', 'b', 'c']);
      expect(prompt.mock.calls).toEqual([[true], [false]]);
      expect(calls.map(call => call.init.body)).toEqual([undefined, write.body, write.body, undefined, write.body, write.body]);
      unregister();
    });

    it('never sends one person’s form for another', async () => {
      respondResults([ended, { body: 'sent' }]);
      const { unregister } = asked('someone-else');
      await expect(api('/clubs/a/bookings', write)).rejects.toMatchObject({ status: 401, message: 'You’re signed in as someone else now, so this was not sent.' });
      expect(calls).toHaveLength(1);
      unregister();
    });

    it('sends nothing when the person went back before signing in, though what is shown may load', async () => {
      const page = Object.assign(new EventTarget(), { location: { pathname: '/c/a/confirm', search: '?start=1' } });
      vi.stubGlobal('window', page);
      respondResults([ended, ended, { body: 'read' }]);
      const unregister = registerSignInPrompt(asking => { if (asking) setTimeout(() => { page.location.pathname = '/c/a/tables'; page.dispatchEvent(new Event('popstate')); finishSignIn('here'); }, 5); });
      const results = await Promise.allSettled([api('/me/wallets'), api('/clubs/a/bookings', write)]);
      expect(results).toMatchObject([{ value: 'read' }, { reason: { message: 'You left that page, so nothing was sent.' } }]);
      expect(calls).toHaveLength(3);
      unregister();
    });

    it('reads again but changes nothing by itself after a sign-in in another tab', async () => {
      respondResults([ended, ended, { body: 'a' }]);
      const { unregister } = asked('elsewhere');
      const results = await Promise.allSettled([api('/me/wallets'), api('/clubs/a/bookings', write)]);
      expect(results).toMatchObject([{ value: 'a' }, { reason: { message: 'You’re signed in again. Press the button once more to go on.' } }]);
      expect(calls).toHaveLength(3);
      unregister();
    });

    it('does not ask a visitor, for the session check, for another kind of 401, or twice in a row', async () => {
      respondResults([ended]);
      await expect(api('/me/wallets')).rejects.toMatchObject({ status: 401 });
      const { prompt, unregister } = asked('here');
      respondResults([ended, { body: { error: 'Email or password is incorrect' }, status: 401 }]);
      await expect(api('/auth/me')).rejects.toMatchObject({ status: 401 });
      await expect(api('/auth/login', write)).rejects.toMatchObject({ message: 'Email or password is incorrect' });
      expect(prompt).not.toHaveBeenCalled();
      respondResults([ended, ended]);
      await expect(api('/me/wallets')).rejects.toMatchObject({ status: 401 });
      expect(prompt.mock.calls).toEqual([[true], [false]]);
      unregister();
    });
  });

  it('falls back to the outage sentence when an error body carries no message', async () => {
    respond({}, { status: 500 });
    await expect(api('/workspace')).rejects.toMatchObject({ message: serviceUnavailableMessage });
  });

  it('prompts once and retries a recent-auth-protected request once', async () => {
    respondResults([
      { body: { error: 'Confirm your identity to continue', code: 'RECENT_AUTH_REQUIRED' }, status: 428 },
      { body: { ok: true }, status: 200 },
    ]);
    const prompt = vi.fn(async () => undefined);
    const unregister = registerRecentAuthHandler(prompt);
    await expect(api('/protected', { method: 'POST', body: '{}' })).resolves.toEqual({ ok: true });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    unregister();
  });
});
