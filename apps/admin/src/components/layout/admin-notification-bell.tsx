'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bell } from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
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

    void (async () => {
      try {
        const res = await fetch('/api/staff-auth/socket-token', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const body = (await res.json()) as {
          data?: { token?: string; realtimeUrl?: string };
        };
        const token = body.data?.token;
        const realtimeUrl = body.data?.realtimeUrl;
        if (!token || !realtimeUrl || cancelled) return;

        socket = io(`${realtimeUrl}/admin`, {
          auth: { token },
          transports: ['websocket', 'polling'],
        });

        socket.on('connect', () => {
          socket?.emit('queue:subscribe', 'disputes');
          socket?.emit('queue:subscribe', 'reports');
        });

        const pushAlert = (event: string, data: unknown) => {
          if (cancelled) return;
          const record = (data ?? {}) as Record<string, unknown>;
          const label =
            typeof record['caseNumber'] === 'string'
              ? record['caseNumber']
              : typeof record['title'] === 'string'
                ? record['title']
                : event;
          setUnreadCount((c) => c + 1);
          setAlerts((prev) =>
            [
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                event,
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
