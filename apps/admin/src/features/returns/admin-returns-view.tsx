'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  adminReturnListItemSchema,
  formatMoney,
  adminReturnViewSchema,
  returnStatusSchema,
  type AdminReturnListItem,
  type AdminReturnView,
} from '@shopnetic/contracts';
import Link from 'next/link';
import { Button, LoadMoreButton, notify, useLoadMore } from '@shopnetic/ui';
import { ADMIN_BASE_PATH } from '@/config/site';
import { useOnline } from '@/hooks/use-online';
import { SellerCombobox } from '@/features/catalog/products/seller-combobox';
import { CarrierTracking } from '@/features/orders/carrier-box';
import { ReturnActionsPanel } from './return-actions-panel';
import { adminApi, AdminApiError } from '@/features/admin-api/client';
import { z } from 'zod';

const listEnvelopeSchema = z.object({
  data: z.array(adminReturnListItemSchema),
  meta: z.object({ nextCursor: z.string().nullable() }).optional(),
});

/** A driver trip exists only in these states; before approval or after the hand-over there is none. */
const TRIP_STATUSES = new Set(['approved', 'pickup_assigned', 'in_transit', 'sending_back']);
export function AdminReturnsView({
  locale,
  canManage = false,
  openReturn,
}: {
  locale: string;
  /** A return number from the URL (Carrier labels): its detail opens by itself. */
  openReturn?: string;
  /** plan/47 RT5 (RT-T22): `return:manage`; `return:read` only sees the console. */
  canManage?: boolean;
}) {
  const online = useOnline();
  const base = `/${locale}/${ADMIN_BASE_PATH}`;
  const t = useTranslations('orders.returns');
  const label = (group: 'reasons' | 'statuses' | 'inspections' | 'attemptReasons', key: string) =>
    t.has(`${group}.${key}`) ? t(`${group}.${key}`) : key;
  const [status, setStatus] = useState<string>('');
  const [reasonKind, setReasonKind] = useState<string>('');
  const [sellerId, setSellerId] = useState<string>('');
  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>('');
  const [items, setItems] = useState<AdminReturnListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminReturnView | null>(null);
  const [retrying, setRetrying] = useState(false);

  /** The open return, and its row in the list, which stays where it is (RV-40). */
  const showDetail = (next: AdminReturnView): void => {
    setDetail(next);
    setItems((prev) =>
      prev.map((r) =>
        r.id === next.id ? { ...r, status: next.status, updatedAt: next.updatedAt } : r,
      ),
    );
  };

  // plan/47 RT3: a card refund refused for good is tried again with the same amounts.
  const retryRefund = async (returnNumber: string) => {
    if (retrying) return;
    setRetrying(true);
    try {
      const raw = await adminApi<unknown>(`/returns/${encodeURIComponent(returnNumber)}/refund`, {
        method: 'POST',
      });
      const parsed = adminReturnViewSchema.safeParse(raw);
      if (!parsed.success) {
        notify.error(t('loadFailed'), 5000);
        return;
      }
      showDetail(parsed.data);
      const st = parsed.data.refund?.status;
      if (st === 'failed') notify.error(t('refund.toast.failed'), 5000);
      else notify.saved(t(st === 'succeeded' ? 'refund.toast.succeeded' : 'refund.toast.pending'));
    } catch (err) {
      notify.error(
        err instanceof AdminApiError && err.status === 0 ? t('offline') : t('refund.toast.error'),
        5000,
      );
    } finally {
      setRetrying(false);
    }
  };

  const fetchPage = useCallback(
    async (cursor?: string) => {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (reasonKind) params.set('reasonKind', reasonKind);
      if (sellerId.trim()) params.set('sellerId', sellerId.trim());
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (cursor) params.set('cursor', cursor);
      const raw = await adminApi<unknown>(`/returns?${params}`, { raw: true });
      const page = listEnvelopeSchema.parse(raw);
      return { rows: page.data, nextCursor: page.meta?.nextCursor ?? null };
    },
    [status, reasonKind, sellerId, from, to],
  );
  const pages = useLoadMore(
    async (cursor) => {
      const { rows, nextCursor } = await fetchPage(cursor);
      return { nextCursor, append: () => setItems((prev) => [...prev, ...rows]) };
    },
    () => notify.error(t(navigator.onLine ? 'loadFailed' : 'offline'), 5000),
  );
  const { begin, setCursor } = pages;

  const load = useCallback(async () => {
    const isCurrent = begin();
    setLoading(true);
    setError(null);
    try {
      const page = await fetchPage();
      if (!isCurrent()) return;
      setItems(page.rows);
      setCursor(page.nextCursor);
    } catch (err) {
      if (!isCurrent()) return;
      if (err instanceof AdminApiError && err.status === 0) {
        setError(t('offline'));
      } else {
        setError(t('loadFailed'));
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [fetchPage, begin, setCursor, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (returnNumber: string) => {
    try {
      const raw = await adminApi<unknown>(`/returns/${encodeURIComponent(returnNumber)}`);
      const parsed = adminReturnViewSchema.safeParse(raw);
      if (parsed.success) {
        showDetail(parsed.data);
      } else {
        setError(t('loadFailed'));
      }
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 0) {
        setError(t('offline'));
      } else {
        setError(t('loadFailed'));
      }
    }
  };

  const openDetailRef = useRef(openDetail);
  const openedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!openReturn || openedRef.current === openReturn) return;
    openedRef.current = openReturn;
    void openDetailRef.current(openReturn);
  }, [openReturn]);

  // The detail is below the list: bring it into view when another return is opened.
  const detailRef = useRef<HTMLDivElement>(null);
  const detailId = detail?.id;
  useEffect(() => {
    const box = detailRef.current;
    if (detailId && box?.scrollIntoView) box.scrollIntoView({ block: 'start' });
  }, [detailId]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <select
          aria-label={t('filters.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
        >
          <option value="">{t('filters.allStatuses')}</option>
          {returnStatusSchema.options.map((s) => (
            <option key={s} value={s}>
              {label('statuses', s)}
            </option>
          ))}
        </select>

        <select
          aria-label={t('filters.reasonKind')}
          value={reasonKind}
          onChange={(e) => setReasonKind(e.target.value)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
        >
          <option value="">{t('filters.allReasons')}</option>
          <option value="seller_fault">{t('filters.sellerFault')}</option>
          <option value="changed_mind">{t('filters.changedMind')}</option>
        </select>

        <div className="flex items-center gap-2">
          <div className="w-60">
            <SellerCombobox
              value={sellerId}
              onChange={setSellerId}
              sellers={[]}
              placeholder={t('filters.allSellers')}
              ariaLabel={t('filters.seller')}
            />
          </div>
          {sellerId ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-10"
              onClick={() => setSellerId('')}
            >
              {t('filters.clearSeller')}
            </Button>
          ) : null}
        </div>

        <label className="flex items-center gap-2 text-sm">
          {t('filters.from')}
          <input
            type="date"
            aria-label={t('filters.from')}
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
            className="h-10 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          {t('filters.to')}
          <input
            type="date"
            aria-label={t('filters.to')}
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            className="h-10 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </label>
      </div>

      {loading ? (
        <div className="space-y-2">
          <div className="h-12 animate-pulse rounded bg-muted" />
          <div className="h-12 animate-pulse rounded bg-muted" />
        </div>
      ) : error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 space-y-2">
          <p className="text-sm text-destructive">{error}</p>
          <Button type="button" variant="outline" onClick={() => void load()} className="min-h-11">
            {t('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {t('empty')}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">{t('columns.returnNumber')}</th>
                <th className="px-4 py-3">{t('columns.orderNumber')}</th>
                <th className="px-4 py-3">{t('columns.seller')}</th>
                <th className="px-4 py-3">{t('columns.item')}</th>
                <th className="px-4 py-3">{t('columns.reason')}</th>
                <th className="px-4 py-3">{t('columns.status')}</th>
                <th className="px-4 py-3">{t('columns.createdAt')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((row) => (
                <tr
                  key={row.id}
                  onClick={() => void openDetail(row.returnNumber)}
                  className="cursor-pointer hover:bg-muted/30"
                >
                  <td className="px-4 py-3 font-mono font-medium">{row.returnNumber}</td>
                  <td className="px-4 py-3 font-mono">{row.orderNumber}</td>
                  <td className="px-4 py-3">{row.sellerName}</td>
                  <td className="px-4 py-3">
                    {row.firstItemTitle} ({row.itemCount})
                  </td>
                  <td className="px-4 py-3">{label('reasons', row.firstReason)}</td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
                      {label('statuses', row.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {new Date(row.createdAt).toLocaleDateString(locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {loading || error ? null : <LoadMoreButton pages={pages} label={t('loadMore')} />}

      {detail ? (
        <div ref={detailRef} className="scroll-mt-20 rounded-xl border bg-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">
              {t('detailTitle', { number: detail.returnNumber })}
            </h2>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDetail(null)}
              className="min-h-11"
            >
              {t('close')}
            </Button>
          </div>
          <dl className="grid gap-1 text-sm sm:grid-cols-2" data-testid="admin-return-summary">
            <div>
              <dt className="inline text-muted-foreground">{t('detail.status')}: </dt>
              <dd className="inline font-medium">{label('statuses', detail.status)}</dd>
            </div>
            {detail.orderNumber ? (
              <div>
                <dt className="inline text-muted-foreground">{t('detail.order')}: </dt>
                <dd className="inline">
                  <Link
                    href={`${base}/orders/${detail.orderId}`}
                    className="font-mono text-primary underline underline-offset-2"
                  >
                    {detail.orderNumber}
                  </Link>
                </dd>
              </div>
            ) : null}
            {detail.sellerName ? (
              <div>
                <dt className="inline text-muted-foreground">{t('detail.seller')}: </dt>
                <dd className="inline">{detail.sellerName}</dd>
              </div>
            ) : null}
            <div>
              <dt className="inline text-muted-foreground">{t('detail.resolution')}: </dt>
              <dd className="inline">
                {t(`detail.resolutions.${detail.resolution}`)} ·{' '}
                {t(`detail.reasonKinds.${detail.reasonKind}`)}
              </dd>
            </div>
            {detail.way === 'carrier' ? (
              <div>
                <dt className="inline text-muted-foreground">{t('detail.trip')}: </dt>
                <dd className="inline" data-testid="admin-return-way">
                  {t('detail.byCarrier')}
                </dd>
              </div>
            ) : TRIP_STATUSES.has(detail.status) ? (
              <div>
                <dt className="inline text-muted-foreground">{t('detail.trip')}: </dt>
                <dd className="inline" data-testid="admin-return-trip">
                  {detail.status === 'sending_back' ? t('detail.toBuyer') : t('detail.toSeller')}
                  {' · '}
                  {detail.assignedTo ? t('detail.assigned') : t('detail.inPool')}
                  {' · '}
                  <Link
                    href={`${base}/deliveries?list=all`}
                    className="text-primary underline underline-offset-2"
                  >
                    {t('detail.deliveries')}
                  </Link>
                </dd>
              </div>
            ) : null}
            {detail.escalationDeadlineAt && detail.status === 'rejected' ? (
              <div>
                <dt className="inline text-muted-foreground">{t('detail.escalateUntil')}: </dt>
                <dd className="inline">
                  {new Date(detail.escalationDeadlineAt).toLocaleString(locale)}
                </dd>
              </div>
            ) : null}
            {detail.disputeId ? (
              <div>
                <dt className="inline text-muted-foreground">{t('detail.case')}: </dt>
                <dd className="inline">
                  <Link
                    href={`${base}/disputes`}
                    className="text-primary underline underline-offset-2"
                  >
                    {t('detail.openCase')}
                  </Link>
                </dd>
              </div>
            ) : null}
            {detail.replacementSubOrderId ? (
              <div>
                <dt className="inline text-muted-foreground">{t('detail.replacement')}: </dt>
                <dd className="inline">
                  <Link
                    href={`${base}/orders/${detail.orderId}`}
                    className="text-primary underline underline-offset-2"
                  >
                    {t('detail.viewReplacement')}
                  </Link>
                </dd>
              </div>
            ) : null}
          </dl>
          <ReturnLabels detail={detail} locale={locale} />
          <ul className="space-y-2 text-sm">
            {detail.lines.map((l) => (
              <li key={l.id} className="rounded border p-3 space-y-1">
                <div className="flex justify-between font-medium">
                  <span>
                    {l.title} × {l.qty}
                  </span>
                  <span>{label('reasons', l.reason)}</span>
                </div>
                {l.note ? <p className="text-xs text-muted-foreground">{l.note}</p> : null}
                {l.photos.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t('photos')}: {l.photos.length}
                  </p>
                ) : null}
                {l.inspection ? (
                  <div className="rounded bg-muted/40 p-2 text-xs space-y-0.5">
                    <p className="font-medium">
                      {t('inspectionResult', { result: label('inspections', l.inspection) })}
                    </p>
                    {l.inspectionNote ? (
                      <p className="text-muted-foreground">{l.inspectionNote}</p>
                    ) : null}
                    {l.inspectionPhotos.length > 0 ? (
                      <p className="text-muted-foreground">
                        {t('inspectionPhotos')}: {l.inspectionPhotos.length}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {detail.refund ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-sm"
              data-testid="admin-return-refund"
            >
              <div className="space-y-0.5">
                <p className="font-medium">
                  {t(`refund.status.${refundStatusKey(detail.refund)}`, {
                    amount: formatMoney(detail.refund.amountMinor, 'USD', locale),
                    wallet: formatMoney(detail.refund.walletMinor, 'USD', locale),
                  })}
                </p>
                {detail.refund.failureCode ? (
                  <p className="text-xs text-destructive">
                    {t('refund.failureCode', { code: detail.refund.failureCode })}
                  </p>
                ) : null}
              </div>
              {detail.refund.status === 'failed' ? (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={retrying}
                  aria-busy={retrying}
                  onClick={() => void retryRefund(detail.returnNumber)}
                >
                  {retrying ? t('refund.retrying') : t('refund.retry')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {detail.attempts && detail.attempts.length > 0 ? (
            <div className="space-y-1 text-xs">
              <h3 className="font-semibold">{t('attempts')}</h3>
              <ul className="space-y-1 text-muted-foreground">
                {detail.attempts.map((a) => (
                  <li key={a.id}>
                    #{a.attemptNo} — {label('attemptReasons', a.reason)}
                    {a.note ? ` (${a.note})` : ''} ({new Date(a.createdAt).toLocaleString(locale)})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <ReturnMoney detail={detail} locale={locale} base={base} />
          <ReturnTimeline detail={detail} locale={locale} />
          {canManage ? (
            <ReturnActionsPanel
              detail={detail}
              online={online}
              onChanged={showDetail}
              onReload={() => void openDetail(detail.returnNumber)}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** plan/50 SH6b: the return label and the send-back label with their scans; never the cost here. */
function ReturnLabels({ detail, locale }: { detail: AdminReturnView; locale: string }) {
  const t = useTranslations('orders.returns.labels');
  const tLabels = useTranslations('shipping.labels');
  if (detail.way !== 'carrier' && detail.carrierLabels.length === 0) return null;
  return (
    <div className="space-y-2 text-sm" data-testid="admin-return-labels">
      <h3 className="text-xs font-semibold">{t('title')}</h3>
      {detail.carrierLabels.length === 0 ? (
        <p className="text-muted-foreground">{t('none')}</p>
      ) : null}
      {detail.carrierLabels.map((l) => (
        <div key={l.id} className="space-y-1 rounded border p-3">
          <CarrierTracking
            facts={l}
            title={l.trackingNo ? t('tracking', { tracking: l.trackingNo }) : t('noTracking')}
            showNews={l.status === 'bought'}
          >
            <p className="break-words text-xs text-muted-foreground">
              {t(`kinds.${l.kind}`)} · {t(`states.${l.status}`)}
              {l.carrier ? ` · ${l.carrier} ${l.service}` : ''}
              {l.boughtAt ? ` · ${new Date(l.boughtAt).toLocaleString(locale)}` : ''}
            </p>
            {l.lastDay && detail.way === 'carrier' && detail.status === 'approved' ? (
              <p className="text-xs">
                {t('lastDay', { date: new Date(l.lastDay).toLocaleDateString(locale) })}
              </p>
            ) : null}
            {l.status === 'failed' && l.failureCode ? (
              <p className="text-xs text-destructive">{tLabels(`failure.${l.failureCode}`)}</p>
            ) : null}
          </CarrierTracking>
        </div>
      ))}
    </div>
  );
}

function ReturnMoney({
  detail,
  locale,
  base,
}: {
  detail: AdminReturnView;
  locale: string;
  base: string;
}) {
  const t = useTranslations('orders.returns.detail');
  const refunds = detail.refunds ?? [];
  if (refunds.length === 0) return null;
  return (
    <div className="space-y-1 text-sm" data-testid="admin-return-refunds">
      <h3 className="text-xs font-semibold">{t('refunds')}</h3>
      <ul className="space-y-1">
        {refunds.map((r) => (
          <li key={r.id} className="flex flex-wrap justify-between gap-2 rounded border p-2">
            <span>
              {formatMoney(r.amountMinor, 'USD', locale)}
              {r.walletMinor > 0
                ? ` (${t('toWallet', { amount: formatMoney(r.walletMinor, 'USD', locale) })})`
                : ''}{' '}
              · {t(`refundStatus.${r.status}`)} · {new Date(r.createdAt).toLocaleString(locale)}
            </span>
          </li>
        ))}
      </ul>
      <Link
        href={`${base}/ledger?account=${encodeURIComponent(`escrow:${detail.sellerId}`)}`}
        className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
      >
        {t('ledger')}
      </Link>
    </div>
  );
}

function ReturnTimeline({ detail, locale }: { detail: AdminReturnView; locale: string }) {
  const t = useTranslations('orders.returns');
  return (
    <div className="space-y-1 text-xs" data-testid="admin-return-timeline">
      <h3 className="font-semibold">{t('timeline')}</h3>
      <ul className="space-y-1 text-muted-foreground">
        {detail.events.map((e) => {
          const type = e.type.replace(/^return\./, '');
          // plan/50 SH-T80: cancelled by the system because the label was never used.
          const key = `events.${type === 'cancelled' && e.payload['reason'] === 'not_sent' ? 'cancelled_not_sent' : type}`;
          return (
            <li key={e.id} className="flex justify-between gap-2">
              <span className="text-foreground">{t.has(key) ? t(key) : e.type}</span>
              <span>{new Date(e.createdAt).toLocaleString(locale)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A paid refund says where the money went: the card, the Shopnetic wallet, or both (plan/47 RT4). */
function refundStatusKey(refund: { status: string; amountMinor: number; walletMinor: number }) {
  if (refund.status !== 'succeeded' || refund.walletMinor <= 0) return refund.status;
  return refund.walletMinor >= refund.amountMinor ? 'succeededWallet' : 'succeededSplit';
}
