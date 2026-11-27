'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bell } from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import { fetchRealtimeTicket, keepTicketFresh, ticketAuth } from '@shopnetic/http-client';
import { formatBadgeCount } from '@shopnetic/contracts';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@shopnetic/ui';

interface StaffAlertItem {
  id: string;
  event: string;
  summary: string;
  createdAt: string;
}

export function AdminNotificationBell() {
  const t = useTranslations('admin');
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [alerts, setAlerts] = useState<StaffAlertItem[]>([]);
  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;
    let stopRenew: (() => void) | null = null;
    const getTicket = () => fetchRealtimeTicket('/api/staff-auth/socket-token');

    void (async () => {
      try {
        // A short ticket whose queue rooms follow this staff member's permissions; the staff
        // access token never reaches page JavaScript (plan/15 section 3).
        const first = await getTicket();
        if (!first || cancelled) return;

        socket = io(`${first.realtimeUrl}/admin`, {
          auth: ticketAuth(getTicket),
          transports: ['websocket', 'polling'],
        });
        stopRenew = keepTicketFresh(socket, getTicket, first.renewWithin);

        socket.on('connect', () => {
          // The gateway ignores queues the ticket does not allow.
          socket?.emit('queue:subscribe', 'disputes');
          socket?.emit('queue:subscribe', 'reports');
        });

        const labelForEvent = (event: string) => {
          switch (event) {
            case 'dispute.updated':
              return t('shell.alertLabels.disputeUpdated');
            case 'report.new':
              return t('shell.alertLabels.reportNew');
            case 'system.alert':
              return t('shell.alertLabels.systemAlert');
            default:
              return t('shell.alertLabels.notification');
          }
        };

        const pushAlert = (event: string, data: unknown) => {
          if (cancelled) return;
          const record = (data ?? {}) as Record<string, unknown>;
          const label =
            typeof record['caseNumber'] === 'string' && record['caseNumber'].length > 0
              ? record['caseNumber']
              : typeof record['title'] === 'string' && record['title'].length > 0
                ? record['title']
                : labelForEvent(event);
          setUnreadCount((c) => c + 1);
          setAlerts((prev) =>
            [
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                event: labelForEvent(event),
                summary: label,
                createdAt: new Date().toISOString(),
              },
              ...prev,
            ].slice(0, 20),
          );
        };

        socket.on('report.new', (d: unknown) => pushAlert('report.new', d));
        socket.on('dispute.updated', (d: unknown) => pushAlert('dispute.updated', d));
        socket.on('system.alert', (d: unknown) => pushAlert('system.alert', d));
        socket.on('notification', (d: unknown) => pushAlert('notification', d));
      } catch {
        // Gateway unavailable; silent fallback.
      }
    })();

    return () => {
      cancelled = true;
      stopRenew?.();
      socket?.disconnect();
    };
  }, []);

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) setUnreadCount(0);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('shell.notifications')}
          title={t('shell.notifications')}
          className="relative ml-auto rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground md:ml-0"
        >
          <Bell className="size-5" aria-hidden />
          {unreadCount > 0 ? (
            <span className="absolute -right-0.5 -top-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">
              {formatBadgeCount(unreadCount)}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-body-sm font-semibold text-foreground">
            {t('shell.notifications')}
          </span>
          {alerts.length > 0 ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setAlerts([])}>
              {t('shell.clearNotifications')}
            </Button>
          ) : null}
        </div>
        {alerts.length === 0 ? (
          <p className="py-4 text-center text-caption text-muted-foreground">
            {t('shell.notificationsEmpty')}
          </p>
        ) : (
          <ul className="max-h-64 space-y-2 overflow-y-auto text-caption">
            {alerts.map((a) => (
              <li key={a.id} className="rounded-control border border-border p-2">
                <p className="font-medium text-foreground">{a.event}</p>
                <p className="text-muted-foreground">{a.summary}</p>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
