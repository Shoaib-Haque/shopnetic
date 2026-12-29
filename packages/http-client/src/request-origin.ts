interface HeaderReader {
  get(name: string): string | null;
}

/**
 * The caller's address as our own proxy saw it: the last entry of `x-forwarded-for`. Everything
 * before it was sent by the caller and can be made up, so it must never reach the API (RV-3).
 * The proxy right in front must put the visitor's address last, or send only that one.
 */
export function clientIp(headers: HeaderReader): string | null {
  const entries = (headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return entries.at(-1) ?? headers.get('x-real-ip');
}

/**
 * A write another website started in the visitor's browser (RV-46). Browsers say so in
 * `sec-fetch-site`; without it (plain http) `origin` is compared with the host. A caller that sends
 * neither is not a browser and carries no visitor's cookies.
 */
export function isCrossSiteWrite(method: string, headers: HeaderReader): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  const site = headers.get('sec-fetch-site');
  if (site !== null) return site === 'cross-site';
  const origin = headers.get('origin');
  if (origin === null) return false;
  const host = headers.get('x-forwarded-host') ?? headers.get('host');
  return !URL.canParse(origin) || new URL(origin).host !== host;
}
