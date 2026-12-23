import { z } from 'zod';
import { recoRailSchema, type RecoRail } from '@shopnetic/contracts';

/**
 * plan/52 RC-T35: a card opened from a rail is noted for the next product page, so its view counts
 * with `source: 'rail'` and the rail's name (RC-T2). Kept in sessionStorage for one minute.
 */
const KEY = 'sn_reco_click';
const MAX_AGE_MS = 60_000;
const noteSchema = z.object({ productId: z.string(), rail: recoRailSchema, at: z.number() });

export function noteRailClick(productId: string, rail: RecoRail): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ productId, rail, at: Date.now() }));
  } catch {
    // Storage blocked (private mode): the view simply counts as from another page.
  }
}

/** The rail this product page was opened from, once; null otherwise. */
export function takeRailClick(productId: string): RecoRail | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const note = noteSchema.safeParse(value);
  if (!note.success || note.data.productId !== productId) return null;
  return Date.now() - note.data.at > MAX_AGE_MS ? null : note.data.rail;
}
