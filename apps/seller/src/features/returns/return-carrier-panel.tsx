'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { LabelBoxSize, ReturnCarrierLabel, SellerReturnView } from '@shopnetic/contracts';
import { Button, Spinner, notify } from '@shopnetic/ui';
import { ExternalLink, Truck } from 'lucide-react';
import { OrdersApiError } from '@/features/orders/api';
import { LABEL_POLL_MS } from '@/features/orders/boxes';
import {
  CarrierTrackingHistory,
  LabelSizeDialog,
  TrackingNumber,
  VoidDialog,
  useLabelFile,
} from '@/features/orders/carrier-label';
import { orderErrorKey } from '@/features/orders/error-copy';
import { useOnline } from '@/features/orders/use-online';
import { fetchReturn, requestSendBackLabel, sendBackLabelLink, voidSendBackLabel } from './api';

const CHANGED_CODES = new Set(['CONFLICT', 'INVALID_STATE', 'RETURN_NOT_FOUND', 'LABEL_NOT_FOUND']);

/**
 * A return that goes by carrier (plan/50 SH6b): where the buyer's box is, and for rejected items
 * the seller's own label to send them back (SH-T73).
 */
export function ReturnCarrierPanel({
  detail,
  locale,
  onChanged,
}: {
  detail: SellerReturnView;
  locale: string;
  onChanged: (next: SellerReturnView) => void;
}) {
  const t = useTranslations('returns.carrier');
  const incoming = detail.carrierLabels.find((l) => l.kind === 'return' && l.status === 'bought');
  const back = detail.carrierLabels.find((l) => l.kind === 'send_back');
  if (detail.way !== 'carrier') return null;
  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-lg border border-dashed p-3 text-sm">
        <p className="flex items-center gap-2 font-medium">
          <Truck className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          {t('incoming')}
        </p>
        {detail.status === 'approved' ? (
          <p className="text-muted-foreground">
            {incoming?.lastDay
              ? t('waiting', {
                  date: new Date(incoming.lastDay).toLocaleDateString(locale, {
                    dateStyle: 'medium',
                  }),
                })
              : t('labelComing')}
          </p>
        ) : null}
        {incoming ? <Tracking label={incoming} locale={locale} /> : null}
      </div>
      {detail.status === 'sending_back' || back ? (
        <SendBackPanel detail={detail} label={back} locale={locale} onChanged={onChanged} />
      ) : null}
    </div>
  );
}

function Tracking({ label, locale }: { label: ReturnCarrierLabel; locale: string }) {
  if (!label.trackingNo && label.trackingEvents.length === 0) return null;
  return (
    <div className="space-y-1">
      {label.trackingNo ? (
        <TrackingNumber number={label.trackingNo} url={label.trackingUrl} />
      ) : null}
      <CarrierTrackingHistory events={label.trackingEvents} locale={locale} />
    </div>
  );
}

/** "Get label" for the rejected items, the bought label, and its void until the first scan. */
function SendBackPanel({
  detail,
  label,
  locale,
  onChanged,
}: {
  detail: SellerReturnView;
  label: ReturnCarrierLabel | undefined;
  locale: string;
  onChanged: (next: SellerReturnView) => void;
}) {
  const t = useTranslations('returns.carrier');
  const tLabels = useTranslations('orders.labels');
  const tOrders = useTranslations('orders');
  const online = useOnline();
  const [dialog, setDialog] = useState<'size' | 'void' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State is too late for a second click in the same frame.
  const running = useRef(false);
  const { opening, openFile } = useLabelFile(() => sendBackLabelLink(detail.returnNumber));

  const inProgress = label?.status === 'pending' || label?.status === 'buying';
  const waitsForAnswer = inProgress || (label?.status === 'bought' && !label.hasFile);
  const latest = useRef(onChanged);
  latest.current = onChanged;
  useEffect(() => {
    if (!waitsForAnswer) return;
    let alive = true;
    const timer = window.setInterval(() => {
      fetchReturn(detail.returnNumber)
        .then((fresh) => {
          if (alive) latest.current(fresh);
        })
        .catch(() => undefined); // the next tick tries again
    }, LABEL_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [waitsForAnswer, detail.returnNumber]);

  /** One call at a time. A return that moved on is read again and the dialog closes. */
  async function run(call: () => Promise<SellerReturnView>, done: (r: SellerReturnView) => void) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await call();
      setDialog(null);
      onChanged(next);
      done(next);
    } catch (err: unknown) {
      if (err instanceof OrdersApiError && CHANGED_CODES.has(err.code)) {
        setDialog(null);
        notify.error(t('changed'), 5000);
        const fresh = await fetchReturn(detail.returnNumber).catch(() => null);
        if (fresh) onChanged(fresh);
      } else {
        const text = tOrders(`errors.${orderErrorKey(err)}`);
        if (dialog === 'size') setError(text);
        else notify.error(text, 5000);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const getLabel = (size: LabelBoxSize) =>
    void run(
      () => requestSendBackLabel(detail.returnNumber, detail.updatedAt, size),
      (next) => {
        if (next.carrierLabels.some((l) => l.kind === 'send_back' && l.status === 'bought')) {
          notify.saved(t('bought'));
        }
      },
    );

  const unsent = detail.status === 'sending_back' && !detail.sendBackPickedUpAt;
  return (
    <div
      className="space-y-2 rounded-lg border border-dashed p-3 text-sm"
      data-testid="send-back-panel"
    >
      <p className="flex items-center gap-2 font-medium">
        <Truck className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        {t('sendBack')}
      </p>
      {inProgress ? (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Spinner className="h-4 w-4" />
          {tLabels('state.buying')}
        </p>
      ) : null}
      {label?.status === 'bought' ? (
        <>
          <p className="break-words">
            {tLabels('carrierLine', { carrier: label.carrier, service: label.service })}
          </p>
          {unsent ? <p className="text-muted-foreground">{t('dropOff')}</p> : null}
          <Tracking label={label} locale={locale} />
        </>
      ) : null}
      {unsent && label?.status === 'failed' ? (
        <p role="alert" className="text-destructive">
          {tLabels(`failure.${label.failureCode ?? 'unknown'}`)}
        </p>
      ) : null}
      {unsent && (label?.status === 'void_pending' || label?.status === 'voided') ? (
        <p className="text-muted-foreground">{t('voided')}</p>
      ) : null}
      {detail.sendBackLabelNeeded && !label ? (
        <p className="text-muted-foreground">{t('needed')}</p>
      ) : null}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {detail.sendBackLabelNeeded ? (
          <Button
            type="button"
            className="min-h-11"
            disabled={busy || !online}
            onClick={() => {
              setError(null);
              setDialog('size');
            }}
          >
            {tLabels(label?.status === 'failed' ? 'tryAgain' : 'get')}
          </Button>
        ) : null}
        {unsent && label?.status === 'bought' && label.hasFile ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5"
            loading={opening}
            disabled={opening || !online}
            onClick={() => void openFile()}
          >
            <ExternalLink className="h-4 w-4" aria-hidden />
            {tLabels('open')}
          </Button>
        ) : null}
        {unsent && label?.status === 'bought' && !label.hasFile ? (
          <p className="text-muted-foreground">{tLabels('fileComing')}</p>
        ) : null}
        {unsent && label?.status === 'bought' ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={busy || !online}
            onClick={() => setDialog('void')}
          >
            {tLabels('voidLabel')}
          </Button>
        ) : null}
      </div>
      {!online ? (
        <p role="status" className="text-destructive">
          {tOrders('errors.offline')}
        </p>
      ) : null}
      <LabelSizeDialog
        openFor={dialog === 'size' ? detail.id : null}
        title={t('formTitle', { number: detail.returnNumber })}
        busy={busy}
        error={error}
        locale={locale}
        onClose={() => setDialog(null)}
        onSubmit={getLabel}
      />
      <VoidDialog
        open={dialog === 'void'}
        body={t('voidBody')}
        busy={busy}
        onClose={() => setDialog(null)}
        onVoid={() =>
          void run(
            () => voidSendBackLabel(detail.returnNumber, detail.updatedAt),
            () => notify.saved(t('voidDone')),
          )
        }
      />
    </div>
  );
}
