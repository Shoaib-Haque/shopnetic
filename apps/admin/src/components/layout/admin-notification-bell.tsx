'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Bell } from 'lucide-react';
import { z } from 'zod';
import { emitStaffAlert } from '@/lib/staff-alert-event';
import { io, type Socket } from 'socket.io-client';
import { fetchRealtimeTicket, keepTicketFresh, ticketAuth } from '@shopnetic/http-client';
import { formatBadgeCount } from '@shopnetic/contracts';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@shopnetic/ui';

/** Fields an admin queue event may carry (plan/15 section 1); anything else is ignored. */
const alertDataSchema = z.object({
  kind: z.string().optional(),
  caseNumber: z.string().optional(),
  title: z.string().optional(),
  targetType: z.string().optional(),
  link: z.string().optional(),
});

interface StaffAlertItem {
  id: string;
  event: string;
  summary: string;
  link?: string;
  createdAt: string;
}

export function AdminNotificationBell({ root = '' }: { root?: string }) {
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
          socket?.emit('queue:subscribe', 'payouts');
          socket?.emit('queue:subscribe', 'wallet');
          socket?.emit('queue:subscribe', 'campaigns');
          socket?.emit('queue:subscribe', 'fraud');
        });

        const labelForEvent = (event: string, kind?: string) => {
          if (kind === 'payment.chargeback_opened') {
            return t('shell.alertLabels.chargebackOpened');
          }
          if (kind === 'payment.reconciliation_alert') {
            return t('shell.alertLabels.reconciliationAlert');
          }
          if (kind === 'payment.payout_alert') {
            return t('shell.alertLabels.payoutAlert');
          }
          if (kind === 'wallet.cashout_requested') {
            return t('shell.alertLabels.walletCashoutRequested');
          }
          if (kind === 'campaign.applications_waiting') {
            return t('shell.alertLabels.campaignApplications');
          }
          if (kind === 'campaign.budget_warning') {
            return t('shell.alertLabels.campaignBudgetWarning');
          }
          if (kind === 'campaign.budget_used_up') {
            return t('shell.alertLabels.campaignBudgetUsedUp');
          }
          if (kind === 'order.held') {
            return t('shell.alertLabels.orderHeld');
          }
          if (kind === 'order.fraud_warning') {
            return t('shell.alertLabels.orderFraudWarning');
          }
          if (kind === 'order.hold_reminder') {
            return t('shell.alertLabels.orderHoldReminder');
          }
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

        const targetLabel = (targetType: string | undefined) => {
          switch (targetType) {
            case 'product':
              return t('shell.alertTargets.product');
            case 'seller':
              return t('shell.alertTargets.seller');
            case 'review':
              return t('shell.alertTargets.review');
            case 'message':
              return t('shell.alertTargets.message');
            case 'order':
              return t('shell.alertTargets.order');
            default:
              return '';
          }
        };

        const pushAlert = (event: string, data: unknown) => {
          if (cancelled) return;
          const parsed = alertDataSchema.safeParse(data);
          const record = parsed.success ? parsed.data : {};
          // Second line: case number, title or report target; never the title repeated.
          // Open queue pages reload on their own kinds (wallet cash-outs, plan/47 RT4).
          emitStaffAlert(record.kind);
          const summary = record.caseNumber || record.title || targetLabel(record.targetType);
          setUnreadCount((c) => c + 1);
          setAlerts((prev) =>
            [
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                event: labelForEvent(event, record.kind),
                summary,
                ...(record.link ? { link: record.link } : {}),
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
                {a.link ? (
                  <Link
                    href={`${root}${a.link}`}
                    onClick={() => setOpen(false)}
                    className="block hover:underline"
                  >
                    <p className="font-medium text-foreground">{a.event}</p>
                    {a.summary ? <p className="text-muted-foreground">{a.summary}</p> : null}
                  </Link>
                ) : (
                  <>
                    <p className="font-medium text-foreground">{a.event}</p>
                    {a.summary ? <p className="text-muted-foreground">{a.summary}</p> : null}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
