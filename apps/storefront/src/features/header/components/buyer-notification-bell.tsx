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
import { useSession } from '@/features/auth/session-store';

const POLL_INTERVAL_MS = 30_000;

function messageFor(
  item: NotificationItem,
  t: ReturnType<typeof useTranslations<'common.notifications'>>,
  locale: string,
): string {
  const number = item.payload.orderNumber ?? '';
  const seller = item.payload.sellerName ?? '';
  const returnNumber = item.payload.returnNumber ?? '';
  switch (item.type) {
    case 'buyer.order_confirmed':
      return t('items.buyer_order_confirmed', { number, seller });
    case 'buyer.digital_ready':
      return t('items.buyer_digital_ready', { number });
    case 'buyer.digital_access_ending':
      return t('items.buyer_digital_access_ending', { number });
    case 'buyer.parcel_picked_up':
      return t('items.buyer_parcel_picked_up', { number });
    case 'buyer.parcel_delivered':
      return t('items.buyer_parcel_delivered', { number });
    case 'buyer.attempt_failed':
      return t('items.buyer_attempt_failed', {
        number,
        attempt: item.payload.attemptNo ?? 1,
      });
    case 'buyer.order_cancelled':
      return t('items.buyer_order_cancelled', { number });
    case 'buyer.payment_refunded':
      return t('items.buyer_payment_refunded', { number });
    case 'buyer.payment_refund_failed':
      return t('items.buyer_payment_refund_failed', { number });
    case 'buyer.payment_declined':
      return t('items.buyer_payment_declined', { number });
    case 'buyer.wallet_cashout_paid':
      return t('items.buyer_wallet_cashout_paid');
    case 'buyer.wallet_cashout_cancelled':
      return t('items.buyer_wallet_cashout_cancelled');
    case 'buyer.message_new':
      return t('items.buyer_message_new');
    case 'buyer.question_answered':
      return t('items.buyer_question_answered', { product: item.payload.productTitle ?? '' });
    case 'buyer.campaign_started':
      return t('items.buyer_campaign_started', { name: item.payload.campaignName ?? '' });
    case 'buyer.parcel_stopped':
      return t('items.buyer_parcel_stopped', { number });
    case 'buyer.return_approved':
      return t('items.buyer_return_approved', { returnNumber });
    case 'buyer.return_label_ready':
      return t('items.buyer_return_label_ready', { returnNumber });
    case 'buyer.return_label_reminder':
      return t('items.buyer_return_label_reminder', { returnNumber });
    case 'buyer.return_not_sent':
      return t('items.buyer_return_not_sent', { returnNumber });
    case 'buyer.return_picked_up':
      return t('items.buyer_return_picked_up', { returnNumber });
    case 'buyer.return_pickup_failed':
      return t('items.buyer_return_pickup_failed', { returnNumber });
    case 'buyer.return_inspected':
      return t('items.buyer_return_inspected', { returnNumber });
    case 'buyer.return_sending_back':
      return t('items.buyer_return_sending_back', { returnNumber });
    case 'buyer.return_escalation_decided':
      return t('items.buyer_return_escalation_decided', { returnNumber });
    case 'buyer.replacement_sent':
      return t('items.buyer_replacement_sent', { returnNumber });
    case 'buyer.return_refunded':
      return t('items.buyer_return_refunded', {
        returnNumber,
        amount: formatMoney(item.payload.amountMinor ?? 0, item.payload.currency ?? 'USD', locale),
      });
    default:
      return number;
  }
}

export function BuyerNotificationBell({ locale }: { locale: string }) {
  const t = useTranslations('common.notifications');
  const session = useSession();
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

  const signedIn = session.status === 'user';

  const fetchUnread = useCallback(async () => {
    if (!signedIn) return;
    try {
      const res = await fetch('/api/notifications/unread-count', { cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as { data?: unknown };
      const parsed = notificationUnreadCountSchema.safeParse(body.data);
      if (parsed.success && mounted.current) setUnreadCount(parsed.data.unreadCount);
    } catch {
      // Background poll ignores transient network errors.
    }
  }, [signedIn]);

  const fetchList = useCallback(
    async (cursor?: string) => {
      if (!signedIn) return;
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
    },
    [signedIn],
  );

  useEffect(() => {
    if (!signedIn) return;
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
        socket = io(`${first.realtimeUrl}/buyer`, {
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
  }, [fetchUnread, signedIn]);

  if (!signedIn) return null;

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
    router.push(
      item.type === 'buyer.campaign_started'
        ? item.payload.campaignSlug
          ? `/${locale}/campaigns/${encodeURIComponent(item.payload.campaignSlug)}`
          : `/${locale}`
        : item.type === 'buyer.question_answered' && item.payload.productSlug
          ? `/${locale}/p/${encodeURIComponent(item.payload.productSlug)}#customer-qa`
          : item.type === 'buyer.message_new'
            ? item.payload.threadId
              ? `/${locale}/account/messages?threadId=${encodeURIComponent(item.payload.threadId)}`
              : `/${locale}/account/messages`
            : item.payload.cashoutId
              ? `/${locale}/account/wallet`
              : item.payload.returnNumber
                ? `/${locale}/account/returns/${encodeURIComponent(item.payload.returnNumber)}`
                : item.payload.orderNumber
                  ? `/${locale}/account/orders/${encodeURIComponent(item.payload.orderNumber)}`
                  : `/${locale}/account/orders`,
    );
  };

  const badge = formatBadgeCount(unreadCount);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unreadCount > 0 ? t('bellLabelUnread', { count: badge }) : t('bellLabel')}
          className="relative flex min-h-11 min-w-11 items-center justify-center rounded px-1.5 py-1 ring-1 ring-transparent transition hover:ring-[color-mix(in_srgb,currentColor_60%,transparent)] focus-visible:outline-none focus-visible:ring-current"
        >
          <Bell className="size-5" aria-hidden="true" />
          {unreadCount > 0 ? (
            <span className="absolute right-0.5 top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-semibold leading-5 text-destructive-foreground tabular-nums">
              {badge}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0 text-foreground sm:w-96">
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
