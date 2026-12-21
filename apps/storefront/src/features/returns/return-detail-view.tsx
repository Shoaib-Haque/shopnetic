'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import {
  buyerReturnViewSchema,
  formatMoney,
  type BuyerReturnView,
  type ReturnEventView,
} from '@shopnetic/contracts';
import { Button, Surface } from '@shopnetic/ui';
import { useBuyerLiveUpdates } from '@/features/realtime/use-buyer-live-updates';
import { ReturnCarrierCard } from './return-carrier-card';
import { ReturnEscalatePanel } from './return-escalate-panel';

const NO_REFUND_STATUSES = new Set(['rejected', 'sending_back', 'closed', 'cancelled']);

/** Text key of a timeline line; a carrier step reads differently from a driver's. */
function eventKey(ev: ReturnEventView): string {
  const type = ev.type.replace(/^return\./, '');
  if (type === 'cancelled' && ev.payload['reason'] === 'not_sent') return 'cancelled_not_sent';
  if (type === 'label_ready' && ev.payload['kind'] === 'send_back') return 'send_back_label_ready';
  if ((type === 'picked_up' || type === 'send_back_picked_up') && ev.payload['byCarrier'] === true)
    return `${type}_carrier`;
  return type;
}

export function ReturnDetailView({
  locale,
  returnNumber,
}: {
  locale: string;
  returnNumber: string;
}) {
  const t = useTranslations('orders.returns');
  const eventLabel = (ev: ReturnEventView): string => {
    const key = `events.${eventKey(ev)}`;
    return t.has(key) ? t(key) : t('events.other');
  };
  const [data, setData] = useState<BuyerReturnView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const cancelLockRef = useRef(false);

  /** `quiet`: a read behind the open page; no skeleton, and a failure leaves the page as it is. */
  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) {
        setLoading(true);
        setError(null);
      }
      const fail = (key: string) => {
        if (!quiet) setError(t(`errors.${key}`));
      };
      try {
        const res = await fetch(`/api/returns/${encodeURIComponent(returnNumber)}`);
        if (res.status === 404) {
          fail('notFound');
          return;
        }
        if (!res.ok) {
          fail('loadFailed');
          return;
        }
        const json = (await res.json()) as { data: unknown };
        const parsed = buyerReturnViewSchema.safeParse(json.data);
        if (!parsed.success) {
          fail('loadFailed');
          return;
        }
        setData(parsed.data);
      } catch {
        fail(
          typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'loadFailed',
        );
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [returnNumber, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const readAgain = useCallback(() => load(true), [load]);
  useBuyerLiveUpdates('return.updated', 'returnNumber', returnNumber, readAgain);

  const handleCancel = async () => {
    if (cancelLockRef.current || cancelling) return;
    cancelLockRef.current = true;
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/returns/${encodeURIComponent(returnNumber)}/cancel`, {
        method: 'POST',
      });
      if (!res.ok) {
        setError(t('errors.cancelFailed'));
        return;
      }
      const json = (await res.json()) as { data: unknown };
      const parsed = buyerReturnViewSchema.safeParse(json.data);
      if (parsed.success) setData(parsed.data);
    } catch {
      setError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('errors.offline')
          : t('errors.cancelFailed'),
      );
    } finally {
      setCancelling(false);
      cancelLockRef.current = false;
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-48 animate-pulse rounded bg-muted" />
        <div className="h-40 animate-pulse rounded-card bg-muted" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <Surface variant="raised" className="p-6 space-y-3">
        <div className="flex items-center gap-2 text-destructive">
          <AlertCircle className="size-5" aria-hidden="true" />
          <p className="text-body-sm font-medium">{error}</p>
        </div>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </Surface>
    );
  }

  if (!data) return null;
  const sendingBack = data.status === 'sending_back';
  const byCarrier = data.way === 'carrier';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-h2 font-bold text-foreground">
            {t('detailTitle', { number: data.returnNumber })}
          </h1>
          <p className="text-body-sm text-muted-foreground">
            {t(
              byCarrier && data.status === 'approved'
                ? 'statuses.approved_carrier'
                : `statuses.${data.status}`,
            )}
          </p>
        </div>
        <Link
          href={`/${locale}/account/orders`}
          className="inline-flex min-h-11 items-center justify-center rounded-control border border-border bg-surface px-4 text-body-sm font-medium text-foreground hover:bg-muted"
        >
          <ArrowLeft className="mr-1.5 size-4" aria-hidden="true" />
          {t('backToOrder')}
        </Link>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-card border border-destructive/40 bg-destructive/10 p-3 text-body-sm text-destructive"
        >
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {data.returnCode ? (
        <Surface
          variant="raised"
          className="p-5 space-y-1.5 border border-primary/30 bg-primary/5"
          data-testid="return-code"
        >
          <h2 className="text-body-sm font-semibold text-foreground">
            {sendingBack ? t('sendBackCodeTitle') : t('codeTitle')}
          </h2>
          <p className="text-h2 font-mono font-bold tracking-widest text-primary">
            {data.returnCode}
          </p>
          <p className="text-caption text-muted-foreground">
            {sendingBack ? t('sendBackCodeHint') : t('codeHint')}
          </p>
        </Surface>
      ) : sendingBack && !byCarrier ? (
        <Surface variant="raised" className="p-5" data-testid="send-back-waiting">
          <p className="text-body-sm text-muted-foreground">{t('sendBackWaiting')}</p>
        </Surface>
      ) : null}

      <ReturnCarrierCard data={data} locale={locale} onReload={() => void readAgain()} />

      {data.replacementSubOrderId ? (
        <Surface variant="raised" className="p-5 space-y-2" data-testid="return-replacement">
          <h2 className="text-body-sm font-semibold text-foreground">{t('replacement.title')}</h2>
          <p className="text-body-sm text-muted-foreground">{t('replacement.sent')}</p>
          <Link
            href={`/${locale}/account/orders`}
            className="inline-flex min-h-11 items-center text-body-sm font-medium text-primary hover:underline"
          >
            {t('replacement.viewOrder')}
          </Link>
        </Surface>
      ) : null}

      {data.ofReplacement ? (
        <p className="text-caption text-muted-foreground" data-testid="return-of-replacement">
          {t('replacement.ofReplacement')}
        </p>
      ) : null}

      {data.messageThreadId ? (
        <Surface
          variant="raised"
          className="p-4 flex items-center justify-between gap-3"
          data-testid="return-message-thread-link"
        >
          <span className="text-body-sm text-muted-foreground">{t('conversationPrompt')}</span>
          <Link
            href={`/${locale}/account/messages?threadId=${encodeURIComponent(data.messageThreadId)}`}
            className="inline-flex min-h-11 items-center rounded-control border border-border px-3 text-body-sm font-medium text-primary hover:bg-muted"
          >
            {t('viewConversation')}
          </Link>
        </Surface>
      ) : null}

      <ReturnEscalatePanel
        data={data}
        locale={locale}
        onChanged={setData}
        onReload={() => void load()}
      />

      <Surface variant="raised" className="p-5 space-y-3">
        <h2 className="text-body-sm font-semibold text-foreground">{t('itemsTitle')}</h2>
        <ul className="divide-y divide-border">
          {data.lines.map((l) => (
            <li key={l.id} className="py-3 space-y-1">
              <div className="flex justify-between gap-2 text-body-sm">
                <span className="font-medium text-foreground">
                  {l.title} × {l.qty}
                </span>
                <span className="text-muted-foreground">{t(`reasons.${l.reason}`)}</span>
              </div>
              {l.note ? <p className="text-caption text-muted-foreground">{l.note}</p> : null}
              {l.inspection ? (
                <div className="rounded bg-muted/40 p-2 text-caption space-y-0.5">
                  <p className="font-medium text-foreground">
                    {t('inspectionResult', { result: t(`inspections.${l.inspection}`) })}
                  </p>
                  {l.inspectionNote ? (
                    <p className="text-muted-foreground">{l.inspectionNote}</p>
                  ) : null}
                  {l.inspectionPhotos.length > 0 ? (
                    <p className="text-muted-foreground">
                      {t('inspectionPhotosCount', { count: l.inspectionPhotos.length })}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Surface>

      {/* No estimate once nothing will be refunded (rejected and not escalated, sent back, closed, cancelled).
          A replacement return shows the box only once a refund exists (replacement failed or out of stock, staff grant). */}
      {data.refundBreakdown &&
      (data.refund != null ||
        (data.resolution === 'refund' && !NO_REFUND_STATUSES.has(data.status))) ? (
        <Surface variant="raised" className="p-5 space-y-2">
          <h2 className="text-body-sm font-semibold text-foreground">
            {data.refund && data.refund.status !== 'wallet_pending'
              ? t('refundTitle')
              : t('previewTitle')}
          </h2>
          <dl className="space-y-1 text-body-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t('previewItems')}</dt>
              <dd className="tabular-nums">
                {formatMoney(data.refundBreakdown.itemsMinor, 'USD', locale)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t('previewItemTax')}</dt>
              <dd className="tabular-nums">
                {formatMoney(data.refundBreakdown.itemTaxMinor, 'USD', locale)}
              </dd>
            </div>
            {data.refundBreakdown.shippingMinor > 0 ? (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">{t('previewShipping')}</dt>
                <dd className="tabular-nums">
                  {formatMoney(data.refundBreakdown.shippingMinor, 'USD', locale)}
                </dd>
              </div>
            ) : null}
            {data.refundBreakdown.shippingTaxMinor > 0 ? (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">{t('previewShippingTax')}</dt>
                <dd className="tabular-nums">
                  {formatMoney(data.refundBreakdown.shippingTaxMinor, 'USD', locale)}
                </dd>
              </div>
            ) : null}
            {data.refundBreakdown.pickupFeeMinor > 0 ? (
              <div className="flex justify-between text-destructive">
                <dt>{t('previewPickupFee')}</dt>
                <dd className="tabular-nums">
                  -{formatMoney(data.refundBreakdown.pickupFeeMinor, 'USD', locale)}
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-border pt-2 font-semibold">
              {/* Same rule as the title: an amount once the refund exists, an estimate before. */}
              <dt>
                {data.refund && data.refund.status !== 'wallet_pending'
                  ? t('refundTotal')
                  : t('previewTotal')}
              </dt>
              <dd className="tabular-nums">
                {formatMoney(data.refundBreakdown.totalMinor, 'USD', locale)}
              </dd>
            </div>
          </dl>
          {data.refund ? (
            <p
              className={`text-body-sm ${data.refund.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}
              data-testid="return-refund-state"
            >
              {data.refund.status === 'succeeded' && data.refund.walletMinor > 0
                ? data.refund.walletMinor >= data.refund.amountMinor
                  ? t('refundState.succeededWallet', {
                      amount: formatMoney(data.refund.amountMinor, 'USD', locale),
                    })
                  : t('refundState.succeededSplit', {
                      card: formatMoney(
                        data.refund.amountMinor - data.refund.walletMinor,
                        'USD',
                        locale,
                      ),
                      wallet: formatMoney(data.refund.walletMinor, 'USD', locale),
                    })
                : t(`refundState.${data.refund.status}`, {
                    amount: formatMoney(data.refund.amountMinor, 'USD', locale),
                  })}
            </p>
          ) : null}
        </Surface>
      ) : null}

      {data.attempts && data.attempts.length > 0 ? (
        <Surface variant="raised" className="p-5 space-y-3">
          <h2 className="text-body-sm font-semibold text-foreground">{t('attemptsTitle')}</h2>
          <ul className="space-y-2 text-caption">
            {data.attempts.map((a) => (
              <li key={a.id} className="flex justify-between gap-2">
                <span>
                  #{a.attemptNo} —{' '}
                  {t.has(`attemptReasons.${a.reason}`)
                    ? t(`attemptReasons.${a.reason}`)
                    : t('attemptReasons.other')}
                  {a.note ? ` (${a.note})` : ''}
                </span>
                <span className="text-muted-foreground">
                  {new Date(a.createdAt).toLocaleString(locale)}
                </span>
              </li>
            ))}
          </ul>
        </Surface>
      ) : null}

      <Surface variant="raised" className="p-5 space-y-3">
        <h2 className="text-body-sm font-semibold text-foreground">{t('timelineTitle')}</h2>
        <ul className="space-y-2 text-caption">
          {data.events.map((ev) => (
            <li key={ev.id} className="flex justify-between gap-2">
              <span className="font-medium text-foreground">{eventLabel(ev)}</span>
              <span className="text-muted-foreground">
                {new Date(ev.createdAt).toLocaleString(locale)}
              </span>
            </li>
          ))}
        </ul>
      </Surface>

      {data.status === 'approved' ? (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={cancelling}
            loading={cancelling}
            onClick={() => void handleCancel()}
          >
            {cancelling ? t('cancelling') : t('cancelButton')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
