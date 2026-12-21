import type { CarrierRate } from './types.js';

/**
 * A provider price such as "7.45" or "13" in cents, without floats (plan/50 SH-T33).
 * Returns `null` for anything else: negative, more than two decimals, empty, not a number.
 */
export function moneyTextToMinor(text: string): bigint | null {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const whole = match[1] ?? '0';
  const cents = (match[2] ?? '').padEnd(2, '0');
  return BigInt(whole) * 100n + BigInt(cents);
}

function byPriceThenDays(a: CarrierRate, b: CarrierRate): number {
  if (a.amountMinor !== b.amountMinor) return a.amountMinor < b.amountMinor ? -1 : 1;
  const da = a.estDays ?? Number.MAX_SAFE_INTEGER;
  const db = b.estDays ?? Number.MAX_SAFE_INTEGER;
  if (da !== db) return da - db;
  return a.rateRef < b.rateRef ? -1 : a.rateRef > b.rateRef ? 1 : 0;
}

function byDaysThenPrice(a: CarrierRate, b: CarrierRate): number {
  const da = a.estDays ?? Number.MAX_SAFE_INTEGER;
  const db = b.estDays ?? Number.MAX_SAFE_INTEGER;
  if (da !== db) return da - db;
  return byPriceThenDays(a, b);
}

/**
 * The one rule that chooses a label (plan/50 SH-T42): the cheapest rate whose estimated days fit
 * the zone's last day; if none fits, the fastest one. Rates without days never fit. When no rate
 * has days at all, the cheapest one. Ties: lower price, fewer days, then rate id, so the choice
 * is the same every time. `null` only when there is no rate.
 */
export function chooseRate(rates: readonly CarrierRate[], zoneDaysMax: number): CarrierRate | null {
  if (rates.length === 0) return null;
  const fitting = rates.filter((r) => r.estDays !== null && r.estDays <= zoneDaysMax);
  if (fitting.length > 0) return [...fitting].sort(byPriceThenDays)[0] ?? null;
  const withDays = rates.filter((r) => r.estDays !== null);
  if (withDays.length > 0) return [...withDays].sort(byDaysThenPrice)[0] ?? null;
  return [...rates].sort(byPriceThenDays)[0] ?? null;
}

/** Carriers that give pay-on-use return labels on this account (probe 2026-12-21, SH-T75). */
export const RETURN_CARRIERS: ReadonlySet<string> = new Set(['USPS']);
