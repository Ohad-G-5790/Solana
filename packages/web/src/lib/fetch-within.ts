/**
 * A request that ends: the whole answer within `ms`, or an error that says so. A browser otherwise waits for minutes
 * on a server that took the request and went quiet, and the page in front of it looks broken.
 */
export async function fetchWithin(url: RequestInfo | URL, init: RequestInit | undefined, ms: number): Promise<Response> {
  try {
    const answer = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
    const body = await answer.text();
    return new Response(body || null, { status: answer.status, statusText: answer.statusText, headers: answer.headers });
  } catch (error) {
    if (/TimeoutError|AbortError/.test((error as Error)?.name ?? "")) throw new TypeError("network timeout: no answer in time");
    throw error;
  }
}
