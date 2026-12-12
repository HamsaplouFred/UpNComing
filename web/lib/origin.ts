/**
 * Writes and paid calls only come from our own pages: the browser's Origin header (sent on every
 * cross-site POST/PUT/DELETE) must match the host the request came to.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host || new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}
