'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { io, type Socket } from 'socket.io-client';

const REFRESH_DEBOUNCE_MS = 2000;

/**
 * Subscribes to public `/catalog` room `product:{productId}` and triggers a
 * debounced server-component refresh when stock, price, or Buy Box changes live.
 */
export function CatalogRealtimeSync({
  productId,
  slug,
  realtimeUrl,
}: {
  productId: string;
  slug: string;
  realtimeUrl: string;
}) {
  const router = useRouter();

  useEffect(() => {
    if (!realtimeUrl) return;
    let socket: Socket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      socket = io(`${realtimeUrl}/catalog`, {
        transports: ['websocket', 'polling'],
      });
      socket.on('connect', () => {
        socket?.emit('product:subscribe', productId);
      });
      const refresh = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          // The product data is cached for a minute: without this the refresh shows the old price.
          void fetch(`/api/catalog/products/${encodeURIComponent(slug)}/expire`, { method: 'POST' })
            .catch(() => undefined)
            .then(() => router.refresh());
        }, REFRESH_DEBOUNCE_MS);
      };
      socket.on('stock.updated', refresh);
      socket.on('price.updated', refresh);
      socket.on('buybox.updated', refresh);
    } catch {
      // Gateway unavailable; manual refresh remains authoritative.
    }
    return () => {
      if (timer) clearTimeout(timer);
      socket?.emit('product:unsubscribe', productId);
      socket?.disconnect();
    };
  }, [productId, slug, realtimeUrl, router]);

  return null;
}
