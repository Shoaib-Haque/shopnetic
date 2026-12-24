'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Bell } from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import { fetchRealtimeTicket, keepTicketFresh, ticketAuth } from '@shopnetic/http-client';
import {
  formatBadgeCount,
  formatMoney,
  notificationListResponseSchema,
  notificationReadResponseSchema,
  notificationUnreadCountSchema,
  realtimeNotificationPushSchema,
  type NotificationItem,
} from '@shopnetic/contracts';
import { Button, Popover, PopoverContent, PopoverTrigger, Skeleton, notify } from '@shopnetic/ui';

const POLL_INTERVAL_MS = 30_000;

/** Payout notifications open `/balance`, order ones the order (plan/45 PO-T24). */
const PAYOUT_TYPES: ReadonlySet<NotificationItem['type']> = new Set([
  'seller.payout_sent',
  'seller.bank_payout_failed',
  'seller.payout_held',
  'seller.payout_hold_released',
  'seller.payout_reserve_changed',
  'seller.payout_outside_recorded',
]);

/** plan/53 SD1: account health notices open `/health`. */
const HEALTH_TYPES: ReadonlySet<NotificationItem['type']> = new Set([
  'seller.health_at_risk',
  'seller.health_warning',
  'seller.health_offers_hidden',
  'seller.health_offers_restored',
  'seller.appeal_decided',
]);

function messageFor(
  item: NotificationItem,
  t: ReturnType<typeof useTranslations<'notifications'>>,
  locale: string,
): string {
  const number = item.payload.orderNumber ?? '';
  const returnNumber = item.payload.returnNumber ?? '';
  switch (item.type) {
    case 'seller.order_new':
      return t('items.seller_order_new', { number });
    case 'seller.order_cancelled':
      return t('items.seller_order_cancelled', { number });
    case 'seller.parcel_returning':
      return t('items.seller_parcel_returning', { number });
    case 'seller.payment_declined':
      return t('items.seller_payment_declined', { number });
    case 'seller.ship_by_reminder':
      return t(
        item.payload.kind === 'today'
          ? 'items.seller_ship_by_reminder_today'
          : 'items.seller_ship_by_reminder_tomorrow',
        { number },
      );
    case 'seller.hold_expiring':
      return t('items.seller_hold_expiring', { number });
    case 'seller.escrow_released':
      return t('items.seller_escrow_released', { number });
    case 'seller.payout_sent':
      return t('items.seller_payout_sent', {
        amount: formatMoney(item.payload.amountMinor ?? 0, item.payload.currency ?? 'USD', locale),
      });
    case 'seller.bank_payout_failed':
      return t('items.seller_bank_payout_failed');
    case 'seller.payout_held':
      return t('items.seller_payout_held', { reason: item.payload.reason ?? '' });
    case 'seller.payout_hold_released':
      return t('items.seller_payout_hold_released');
    case 'seller.payout_reserve_changed':
      return (item.payload.reservePercent ?? 0) > 0
        ? t('items.seller_payout_reserve_set', {
            percent: item.payload.reservePercent ?? 0,
            days: item.payload.reserveDays ?? 0,
          })
        : t('items.seller_payout_reserve_off');
    case 'seller.payout_outside_recorded':
      return t('items.seller_payout_outside_recorded', {
        amount: formatMoney(item.payload.amountMinor ?? 0, item.payload.currency ?? 'USD', locale),
      });
    case 'seller.message_new':
      return t('items.seller_message_new');
    case 'seller.message_unanswered':
      return t('items.seller_message_unanswered');
    case 'seller.campaign_update':
      return t(`items.campaign_${item.payload.campaignChange ?? 'invited'}`, {
        campaign: item.payload.campaignName ?? '',
        count: item.payload.count ?? 1,
        reason: item.payload.reason ?? '',
      });
    case 'seller.dispute_opened':
      return t('items.seller_dispute_opened', { number });
    case 'seller.carrier_no_scan':
      return t('items.seller_carrier_no_scan', { number });
    case 'seller.carrier_problem':
      return t('items.seller_carrier_problem', { number });
    case 'seller.return_coming':
      return t('items.seller_return_coming', { returnNumber });
    case 'seller.return_arrived':
      return t('items.seller_return_arrived', { returnNumber });
    case 'seller.return_inspect_reminder':
      return t('items.seller_return_inspect_reminder', { returnNumber });
    case 'seller.return_send_back_no_scan':
      return t('items.seller_return_send_back_no_scan', { returnNumber });
    case 'seller.return_escalated':
      return t('items.seller_return_escalated', { returnNumber });
    case 'seller.return_escalation_decided':
      return t('items.seller_return_escalation_decided', { returnNumber });
    case 'seller.digital_file_refused':
      return t('items.seller_digital_file_refused', { fileName: item.payload.fileName ?? '' });
    case 'seller.digital_sold':
      return t('items.seller_digital_sold', { number });
    case 'seller.digital_low_keys':
      return t('items.seller_digital_low_keys', { count: item.payload.keysLeft ?? 0 });
    case 'seller.health_at_risk':
      return t('items.seller_health_at_risk', { metrics: item.payload.reason ?? '' });
    case 'seller.health_warning':
      return t('items.seller_health_warning', {
        date: item.payload.hideOn ? new Date(`${item.payload.hideOn}T00:00:00Z`) : new Date(),
      });
    case 'seller.health_offers_hidden':
      return t('items.seller_health_offers_hidden', { count: item.payload.count ?? 0 });
    case 'seller.health_offers_restored':
      return t('items.seller_health_offers_restored');
    case 'seller.appeal_decided':
      return t(
        item.payload.appealOutcome === 'accepted'
          ? 'items.seller_appeal_accepted'
          : 'items.seller_appeal_rejected',
      );
    default:
      return number;
  }
}

export function SellerNotificationBell({ locale }: { locale: string }) {
  const t = useTranslations('notifications');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const mounted = useRef(true);

  const fetchUnread = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications/unread-count', { cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as { data?: unknown };
      const parsed = notificationUnreadCountSchema.safeParse(body.data);
      if (parsed.success && mounted.current) setUnreadCount(parsed.data.unreadCount);
    } catch {
      // Background poll ignores transient network errors.
    }
  }, []);

  const fetchList = useCallback(async (cursor?: string) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('offline');
      return;
    }
    if (cursor) setLoadingMore(true);
    else setLoading(true);
    setError(null);

    try {
      const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const res = await fetch(`/api/notifications${qs}`, { cache: 'no-store' });
      if (!res.ok) {
        setError('failed');
        return;
      }
      const parsed = notificationListResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError('failed');
        return;
      }
      if (!mounted.current) return;
      setUnreadCount(parsed.data.meta.unreadCount);
      setNextCursor(parsed.data.meta.nextCursor);
      setItems((prev) => (cursor ? [...prev, ...parsed.data.data] : parsed.data.data));
    } catch {
      if (mounted.current) {
        setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
      }
    } finally {
      if (mounted.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void fetchUnread();
    const timer = window.setInterval(() => void fetchUnread(), POLL_INTERVAL_MS);
    const onFocus = () => void fetchUnread();
    window.addEventListener('focus', onFocus);
    // Opening a conversation clears its bell entry on the server.
    window.addEventListener('shopnetic:messages-updated', onFocus);

    let socket: Socket | null = null;
    let stopRenew: (() => void) | null = null;
    const getTicket = () => fetchRealtimeTicket('/api/notifications/socket-token');
    void (async () => {
      try {
        // A short ticket, never the access token (plan/15 section 3).
        const first = await getTicket();
        if (!first || !mounted.current) return;
        socket = io(`${first.realtimeUrl}/seller`, {
          auth: ticketAuth(getTicket),
          transports: ['websocket', 'polling'],
        });
        stopRenew = keepTicketFresh(socket, getTicket, first.renewWithin);
        socket.on('connect', () => void fetchUnread());
        socket.on('notification', (raw: unknown) => {
          const parsed = realtimeNotificationPushSchema
            .pick({ notification: true, unreadCount: true })
            .safeParse(raw);
          if (!parsed.success || !mounted.current) return;
          setUnreadCount(parsed.data.unreadCount);
          setItems((prev) => [
            parsed.data.notification,
            ...prev.filter((n) => n.id !== parsed.data.notification.id),
          ]);
        });
        const notifyMessagesUpdated = () => {
          window.dispatchEvent(new CustomEvent('shopnetic:messages-updated'));
        };
        socket.on('message.new', notifyMessagesUpdated);
        socket.on('message.read', notifyMessagesUpdated);
      } catch {
        // Polling fallback remains active when realtime gateway is unavailable.
      }
    })();

    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('shopnetic:messages-updated', onFocus);
      stopRenew?.();
      socket?.disconnect();
    };
  }, [fetchUnread]);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) void fetchList();
  };

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      const res = await fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ all: true }),
      });
      if (!res.ok) {
        notify.error(t('markReadError'));
        return;
      }
      const body = (await res.json()) as { data?: unknown };
      const parsed = notificationReadResponseSchema.safeParse(body.data);
      if (!parsed.success) {
        notify.error(t('markReadError'));
        return;
      }
      const nowIso = new Date().toISOString();
      setUnreadCount(parsed.data.unreadCount);
      setItems((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: nowIso })));
    } catch {
      notify.error(t('markReadError'));
    } finally {
      setMarkingAll(false);
    }
  };

  const handleItemClick = async (item: NotificationItem) => {
    if (!item.readAt) {
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, readAt: nowIso } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
      void fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: [item.id] }),
      });
    }
    setOpen(false);
    const target =
      item.type === 'seller.message_new' || item.type === 'seller.message_unanswered'
        ? item.payload.threadId
          ? `/${locale}/messages?threadId=${encodeURIComponent(item.payload.threadId)}`
          : `/${locale}/messages`
        : PAYOUT_TYPES.has(item.type)
          ? `/${locale}/balance`
          : HEALTH_TYPES.has(item.type)
            ? `/${locale}/health`
            : item.type === 'seller.digital_file_refused' || item.type === 'seller.digital_low_keys'
              ? item.payload.offerId
                ? `/${locale}/offers?digital=${encodeURIComponent(item.payload.offerId)}`
                : `/${locale}/offers`
              : item.type === 'seller.campaign_update'
                ? item.payload.campaignId
                  ? `/${locale}/campaigns/${item.payload.campaignId}`
                  : `/${locale}/campaigns`
                : item.payload.returnNumber
                  ? `/${locale}/returns?return=${encodeURIComponent(item.payload.returnNumber)}`
                  : item.payload.subOrderId
                    ? `/${locale}/orders/${item.payload.subOrderId}`
                    : `/${locale}/orders`;
    router.push(target);
  };

  const badge = formatBadgeCount(unreadCount);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unreadCount > 0 ? t('bellLabelUnread', { count: badge }) : t('bellLabel')}
          className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Bell className="h-5 w-5" aria-hidden="true" />
          {unreadCount > 0 ? (
            <span className="absolute right-1 top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-semibold leading-5 text-destructive-foreground tabular-nums">
              {badge}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0 sm:w-96">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="text-sm font-semibold">{t('title')}</h2>
          {unreadCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={markingAll}
              disabled={markingAll}
              onClick={handleMarkAllRead}
              className="h-auto px-2 py-1 text-xs"
            >
              {t('markAllRead')}
            </Button>
          ) : null}
        </div>
        <div className="max-h-96 overflow-y-auto">
          {loading ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : error ? (
            <div className="space-y-2 p-4 text-center text-sm text-muted-foreground">
              <p>{t(error === 'offline' ? 'offline' : 'loadError')}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void fetchList()}>
                {t('retry')}
              </Button>
            </div>
          ) : items.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            <ul className="divide-y">
              {items.map((item) => {
                const unread = item.readAt === null;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void handleItemClick(item)}
                      className={`flex w-full items-start gap-2.5 px-4 py-3 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                        unread ? 'bg-muted/30 font-medium' : 'text-muted-foreground'
                      }`}
                    >
                      <span
                        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                          unread ? 'bg-primary' : 'bg-transparent'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 break-words">
                        {messageFor(item, t, locale)}
                      </span>
                      {unread ? (
                        <span className="shrink-0 text-xs font-medium text-primary">
                          {t('unreadTag')}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {nextCursor && !loading && !error ? (
          <div className="border-t p-2 text-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={loadingMore}
              disabled={loadingMore}
              onClick={() => void fetchList(nextCursor)}
              className="w-full"
            >
              {t('loadMore')}
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
