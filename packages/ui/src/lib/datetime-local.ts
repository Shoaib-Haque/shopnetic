/**
 * Format an ISO-8601 timestamp in local wall-clock time for `<input type="datetime-local">` (`YYYY-MM-DDTHH:mm`).
 */
export function toDatetimeLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Parse a `<input type="datetime-local">` value in local time back into an ISO-8601 UTC string.
 */
export function toIsoFromLocal(local: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (m) {
    const d = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      0,
      0,
    );
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const fallback = new Date(local);
  return Number.isNaN(fallback.getTime()) ? new Date().toISOString() : fallback.toISOString();
}
