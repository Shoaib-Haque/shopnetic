function hasControlChars(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/**
 * Post-sign-in return path from `?next=` (storefront) or `?returnTo=` (seller portal). Only a same-site path under the
 * current locale is accepted (no `//host`, no `\`, no scheme, no auth pages) —
 * anything else falls back to the locale home, so `next` can't be used as an
 * open redirect.
 */
export function safeNextPath(locale: string, raw: string | string[] | undefined): string {
  const home = `/${locale}`;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || value.length > 512) return home;
  if (!value.startsWith(`${home}/`) && value !== home) return home;
  if (value.startsWith('//') || value.includes('\\') || hasControlChars(value)) return home;
  // `..` could still walk out of the locale, also written as %2e.
  if (/\/(\.|%2e){1,2}([/?#]|$)/i.test(value)) return home;
  if (/^\/[a-z]{2}\/(login|register|verify-email)([/?#]|$)/.test(value)) return home;
  return value;
}
