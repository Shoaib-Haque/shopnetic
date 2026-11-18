import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cartStore } from './cart-store';

describe('cartStore', () => {
  beforeEach(() => {
    cartStore.setItemCount(0);
    vi.restoreAllMocks();
  });

  it('sets and gets item count', () => {
    expect(cartStore.getState().itemCount).toBe(0);
    cartStore.setItemCount(5);
    expect(cartStore.getState().itemCount).toBe(5);
  });

  it('notifies subscribers on change', () => {
    const listener = vi.fn();
    const unsubscribe = cartStore.subscribe(listener);

    cartStore.setItemCount(3);
    expect(listener).toHaveBeenCalledTimes(1);

    cartStore.setItemCount(3);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    cartStore.setItemCount(4);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('refetches summary from API', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { itemCount: 8 } }),
    } as Response);

    const count = await cartStore.refetchSummary();
    expect(count).toBe(8);
    expect(cartStore.getState().itemCount).toBe(8);
  });

  it('handles fetch failure gracefully without throwing', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Network error'));

    const count = await cartStore.refetchSummary();
    expect(count).toBe(0);
    expect(cartStore.getState().itemCount).toBe(0);
  });
});
