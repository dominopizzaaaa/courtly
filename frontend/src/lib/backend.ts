/** Server-side reads of the public API, for pages that search engines and link
 * previews must be able to read. The browser uses api.ts instead. */

const timeoutMs = 8_000;

export function backendOrigin() {
  const configured = (process.env.BACKEND_URL || 'http://127.0.0.1:4000').trim().replace(/\/+$/u, '');
  return /^https?:\/\//iu.test(configured) ? configured : `https://${configured}`;
}

/**
 * One public GET. Null means Courtly itself said "no such thing". Anything else
 * that goes wrong throws, so an outage is never shown as a missing club.
 * Without `revalidate` the answer is always fresh.
 */
export async function publicApi<T>(path: string, options: { revalidate?: number } = {}): Promise<T | null> {
  const response = await fetch(`${backendOrigin()}/api/public${path}`, {
    signal: AbortSignal.timeout(timeoutMs),
    ...(options.revalidate === undefined ? { cache: 'no-store' as const } : { next: { revalidate: options.revalidate } }),
  });
  const body: unknown = response.headers.get('content-type')?.includes('application/json') ? await response.json() : undefined;
  if (response.ok && body !== undefined) return body as T;
  // A 404 without Courtly's own sentence came from a gateway in front of it.
  if (response.status === 404 && typeof (body as { error?: unknown } | undefined)?.error === 'string') return null;
  throw new Error(`Courtly's API answered ${response.status} for ${path}`);
}
