import { ApiError, api } from '@/lib/api';

/**
 * Loads one thing of the person's own, answering null when it isn't there (an
 * old or mistyped link, or someone else's). That is not an outage, so the page
 * says so instead of offering "Try again", which could never work. For `useApi`'s `load`.
 */
export async function orMissing<T>(path: string): Promise<T | null> {
  try { return await api<T>(path); }
  catch (cause) { if (cause instanceof ApiError && cause.status === 404) return null; throw cause; }
}
