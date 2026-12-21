'use client';

import { useEffect } from 'react';
import { io, type Socket } from 'socket.io-client';
import { z } from 'zod';
import { fetchRealtimeTicket, keepTicketFresh, ticketAuth } from '@shopnetic/http-client';

const SETTLE_MS = 1000;

/**
 * Reads a buyer page again when the gateway names it (`plan/15`): `event` whose `field` is `value`.
 * Several events in one second cause one read. Without the gateway the page works as before.
 */
export function useBuyerLiveUpdates(
  event: 'order.updated' | 'return.updated',
  field: 'orderNumber' | 'returnNumber',
  value: string,
  onChange: () => Promise<void> | void,
): void {
  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;
    let stopRenew: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const getTicket = () => fetchRealtimeTicket('/api/notifications/socket-token');

    void (async () => {
      try {
        const first = await getTicket();
        if (!first || cancelled) return;
        socket = io(`${first.realtimeUrl}/buyer`, {
          auth: ticketAuth(getTicket),
          transports: ['websocket', 'polling'],
        });
        stopRenew = keepTicketFresh(socket, getTicket, first.renewWithin);
        socket.on(event, (raw: unknown) => {
          if (cancelled) return;
          const parsed = z.record(z.unknown()).safeParse(raw);
          if (!parsed.success || parsed.data[field] !== value) return;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = null;
            if (!cancelled) void onChange();
          }, SETTLE_MS);
        });
      } catch {
        // Gateway unavailable; manual refresh remains authoritative.
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stopRenew?.();
      socket?.disconnect();
    };
  }, [event, field, value, onChange]);
}
