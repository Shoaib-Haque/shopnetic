'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { cartSummaryEnvelopeSchema } from '@shopnetic/contracts';

export interface CartState {
  itemCount: number;
  isInitialized: boolean;
}

let state: CartState = {
  itemCount: 0,
  isInitialized: false,
};

const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export const cartStore = {
  getState(): CartState {
    return state;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setItemCount(count: number): void {
    state = { ...state, itemCount: Math.max(0, count), isInitialized: true };
    emitChange();
  },
  async refetchSummary(): Promise<number> {
    try {
      const res = await fetch('/api/cart/summary', { cache: 'no-store' });
      if (res.ok) {
        const parsed = cartSummaryEnvelopeSchema.safeParse(await res.json());
        if (parsed.success) {
          const count = parsed.data.data.itemCount;
          cartStore.setItemCount(count);
          return count;
        }
      }
    } catch {
      // Non-blocking: background sync failure should not throw
    }
    return state.itemCount;
  },
};

export function useCartCount(): number {
  const count = useSyncExternalStore(
    cartStore.subscribe,
    () => cartStore.getState().itemCount,
    () => 0,
  );

  useEffect(() => {
    if (!cartStore.getState().isInitialized) {
      void cartStore.refetchSummary();
    }
  }, []);

  return count;
}
