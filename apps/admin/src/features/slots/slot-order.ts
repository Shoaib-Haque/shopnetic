import type { AdminSlotItem } from '@shopnetic/contracts';

type Positioned = Pick<AdminSlotItem, 'id' | 'position' | 'startsAt'>;

/** The list with the item at `from` moved to `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * The order call takes every item of the slot that has not ended (CM-T50), but the screen shows one
 * state at a time. The shown ids take the places they already had, in their new order; the others
 * stay where they are.
 */
export function wholeOrder(all: readonly Positioned[], shown: readonly string[]): string[] {
  const inTab = new Set(shown);
  const queue = [...shown];
  return [...all]
    .sort(
      (a, b) =>
        a.position - b.position || a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id),
    )
    .flatMap((item) => (inTab.has(item.id) ? (queue.shift() ?? []) : item.id));
}
