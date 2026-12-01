/** "12.5" for 1250 bps, "10" for 1000 (C5 volume %, plan/34 VP9). Usable on server and client. */
export function bpsToPercent(bps: number): string {
  const v = bps / 100;
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2)));
}
