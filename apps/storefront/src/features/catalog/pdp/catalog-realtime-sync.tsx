'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { io, type Socket } from 'socket.io-client';

/**
 * Subscribes to public `/catalog` room `product:{productId}` and triggers a
 * server-component refresh when stock, price, or Buy Box changes live.
 */
export function CatalogRealtimeSync({ productId }: { productId: string }) {
  const router = useRouter();

  useEffect(() => {
    const realtimeUrl = process.env['NEXT_PUBLIC_REALTIME_URL'] ?? 'http://localhost:4001';
    let socket: Socket | null = null;
    try {
      socket = io(`${realtimeUrl}/catalog`, {
        transports: ['websocket', 'polling'],
      });
      socket.on('connect', () => {
        socket?.emit('product:subscribe', productId);
      });
      const refresh = () => router.refresh();
      socket.on('stock.updated', refresh);
      socket.on('price.updated', refresh);
      socket.on('buybox.updated', refresh);
    } catch {
      // Gateway unavailable; manual refresh remains authoritative.
    }
    return () => {
      socket?.emit('product:unsubscribe', productId);
      socket?.disconnect();
    };
  }, [productId, router]);

  return null;
}
