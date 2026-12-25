'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  LABEL_SIDE_MAX_MM,
  LABEL_SIDE_MIN_MM,
  LABEL_WEIGHT_MAX_G,
  LABEL_WEIGHT_MIN_G,
  type LabelBoxSize,
  type SellerOrderBox,
  type SellerOrderSummary,
} from '@shopnetic/contracts';
import {
  Button,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Spinner,
  notify,
} from '@shopnetic/ui';
import { ExternalLink, Truck } from 'lucide-react';
import { useSellerCan } from '@/features/common/access/seller-access-provider';
import { OrdersApiError, boxLabelLink } from './api';
import { isLabelInProgress } from './boxes';
import { orderErrorKey } from './error-copy';
import { useOnline } from './use-online';
import type { OrderActions, SplitTarget } from './use-order-actions';

const G_PER_LB = 453.59237;
const MM_PER_IN = 25.4;

/** Grams from a kg text (up to 3 decimals) within the carrier's limits; null otherwise. */
export function parseLabelKg(text: string): number | null {
  const value = text.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(value)) return null;
  const g = Math.round(Number(value) * 1000);
  return g >= LABEL_WEIGHT_MIN_G && g <= LABEL_WEIGHT_MAX_G ? g : null;
}

/** Millimetres from a cm text (up to 1 decimal) within the carrier's limits; null otherwise. */
export function parseLabelCm(text: string): number | null {
  const value = text.trim();
  if (!/^\d+(\.\d)?$/.test(value)) return null;
  const mm = Math.round(Number(value) * 10);
  return mm >= LABEL_SIDE_MIN_MM && mm <= LABEL_SIDE_MAX_MM ? mm : null;
}

const kgText = (g: number | null): string => (g === null ? '' : String(g / 1000));
const cmText = (mm: number | null): string => (mm === null ? '' : String(mm / 10));

type SizeField = 'weight' | 'length' | 'width' | 'height';
const SIDES = ['length', 'width', 'height'] as const;

/** "Get label": weight and size of the packed box (plan/50 SH-T41). */
export function GetLabelDialog({
  target,
  busy,
  error,
  locale,
  onClose,
  onSubmit,
}: {
  target: SplitTarget | null;
  busy: boolean;
  /** Message key under `orders.errors`; what was typed stays. */
  error: string | null;
  locale: string;
  onClose: () => void;
  onSubmit: (target: SplitTarget, size: LabelBoxSize) => void;
}) {
  const t = useTranslations('orders.labels');
  const tOrders = useTranslations('orders');
  return (
    <LabelSizeDialog
      openFor={target?.box.id ?? null}
      title={
        target && target.order.boxes.length > 1
          ? t('form.titleBox', { no: target.box.boxNo })
          : t('form.title')
      }
      hint={target?.box.labelSize ?? null}
      charges={target?.box.labelCharges ?? false}
      busy={busy}
      error={error === null ? null : tOrders(`errors.${error}`)}
      locale={locale}
      onClose={onClose}
      onSubmit={(size) => (target ? onSubmit(target, size) : undefined)}
    />
  );
}

/** The weight and size form of a carrier label: a box of an order, or a send-back of a return. */
export function LabelSizeDialog({
  openFor,
  title,
  hint = null,
  charges = false,
  busy,
  error,
  locale,
  onClose,
  onSubmit,
}: {
  /** What the label is for; null = closed. A new value starts a fresh form. */
  openFor: string | null;
  title: string;
  hint?: SellerOrderBox['labelSize'];
  /** The buyer's card is charged when the label is bought. */
  charges?: boolean;
  busy: boolean;
  /** The text to show; what was typed stays. */
  error: string | null;
  locale: string;
  onClose: () => void;
  onSubmit: (size: LabelBoxSize) => void;
}) {
  const t = useTranslations('orders.labels');
  const tOrders = useTranslations('orders');
  const id = useId();
  const online = useOnline();
  const [form, setForm] = useState<Record<SizeField, string>>({
    weight: '',
    length: '',
    width: '',
    height: '',
  });
  const [tried, setTried] = useState(false);

  useEffect(() => {
    setForm({
      weight: kgText(hint?.weightG ?? null),
      length: cmText(hint?.lengthMm ?? null),
      width: cmText(hint?.widthMm ?? null),
      height: cmText(hint?.heightMm ?? null),
    });
    setTried(false);
    // A new box starts from its own values; the hint object is new on every read.
  }, [openFor]);

  const weightG = parseLabelKg(form.weight);
  const sides = {
    length: parseLabelCm(form.length),
    width: parseLabelCm(form.width),
    height: parseLabelCm(form.height),
  };
  const one = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const errorOf = (field: SizeField): string | undefined => {
    if (!tried) return undefined;
    const empty = form[field].trim() === '';
    if (field === 'weight') {
      return weightG === null ? t(empty ? 'form.required' : 'form.weightRange') : undefined;
    }
    return sides[field] === null ? t(empty ? 'form.required' : 'form.sideRange') : undefined;
  };

  function submit() {
    setTried(true);
    if (openFor === null || busy || !online) return;
    const { length, width, height } = sides;
    if (weightG === null || length === null || width === null || height === null) return;
    onSubmit({ weightG, lengthMm: length, widthMm: width, heightMm: height });
  }

  const field = (name: SizeField, unit: 'kg' | 'cm', other: string | null) => (
    <Field
      label={t(`form.${name}`)}
      htmlFor={`${id}-${name}`}
      error={errorOf(name)}
      hint={other ?? undefined}
    >
      <div className="relative">
        <Input
          id={`${id}-${name}`}
          inputMode="decimal"
          value={form[name]}
          disabled={busy}
          aria-invalid={errorOf(name) !== undefined}
          onChange={(e) => {
            const { value } = e.target;
            setForm((f) => ({ ...f, [name]: value }));
          }}
          className="min-h-11 pr-10"
        />
        <span
          className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-sm text-muted-foreground"
          aria-hidden="true"
        >
          {unit}
        </span>
      </div>
    </Field>
  );

  return (
    <Modal
      open={openFor !== null}
      onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}
    >
      <ModalContent size="md" closeLabel={tOrders('close')}>
        <ModalHeader>
          <ModalTitle>{title}</ModalTitle>
          <ModalDescription>{t('form.body')}</ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-4">
          {error ? (
            <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {field(
            'weight',
            'kg',
            weightG === null ? null : t('form.inLb', { value: one.format(weightG / G_PER_LB) }),
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            {SIDES.map((side) => {
              const mm = sides[side];
              return (
                <div key={side}>
                  {field(
                    side,
                    'cm',
                    mm === null ? null : t('form.inIn', { value: one.format(mm / MM_PER_IN) }),
                  )}
                </div>
              );
            })}
          </div>
          {charges ? <p className="rounded-md bg-muted p-3 text-sm">{t('form.charges')}</p> : null}
          {!online ? (
            <p role="status" className="text-sm text-destructive">
              {tOrders('errors.offline')}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} className="min-h-11">
            {t('form.cancel')}
          </Button>
          <Button onClick={submit} loading={busy} disabled={busy || !online} className="min-h-11">
            {t('form.submit')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/** "Void label": the box waits again and needs a new label (plan/50 SH-T49). */
export function VoidLabelDialog({
  target,
  busy,
  onClose,
  onVoid,
}: {
  target: SplitTarget | null;
  busy: boolean;
  onClose: () => void;
  onVoid: (target: SplitTarget) => void;
}) {
  const t = useTranslations('orders.labels');
  return (
    <VoidDialog
      open={target !== null}
      body={t('void.body')}
      busy={busy}
      onClose={onClose}
      onVoid={() => (target ? onVoid(target) : undefined)}
    />
  );
}

/** Asks before a bought label is voided; `body` says what happens to the parcel. */
export function VoidDialog({
  open,
  body,
  busy,
  onClose,
  onVoid,
}: {
  open: boolean;
  body: string;
  busy: boolean;
  onClose: () => void;
  onVoid: () => void;
}) {
  const t = useTranslations('orders.labels');
  const tOrders = useTranslations('orders');
  return (
    <Modal open={open} onOpenChange={(next) => (!next && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={tOrders('close')}>
        <ModalHeader>
          <ModalTitle>{t('void.title')}</ModalTitle>
          <ModalDescription>{body}</ModalDescription>
        </ModalHeader>
        <ModalFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} className="min-h-11">
            {t('void.keep')}
          </Button>
          <Button
            variant="destructive"
            onClick={() => (busy ? undefined : onVoid())}
            loading={busy}
            disabled={busy}
            className="min-h-11"
          >
            {t('void.confirm')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/** Opens a label file in a new tab, one at a time; a failure is a toast. */
export function useLabelFile(link: () => Promise<string>): {
  opening: boolean;
  openFile: () => Promise<void>;
} {
  const tOrders = useTranslations('orders');
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);

  async function openFile() {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    // Opened before the answer, so the browser does not block it as a popup.
    const tab = window.open('', '_blank');
    try {
      const url = await link();
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (err: unknown) {
      tab?.close();
      const key =
        err instanceof OrdersApiError && err.code === 'LABEL_NOT_FOUND'
          ? 'labelFileMissing'
          : orderErrorKey(err);
      notify.error(tOrders(`errors.${key}`), 5000);
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }
  return { opening, openFile };
}

/** The label of one carrier box: its state and what can be done (plan/50 SH4b step 3). */
export function CarrierLabelPanel({
  order,
  box,
  actions,
}: {
  order: SellerOrderSummary;
  box: SellerOrderBox;
  actions: OrderActions;
}) {
  const t = useTranslations('orders.labels');
  const locale = useLocale();
  const online = useOnline();
  const canShip = useSellerCan()('seller:shipments:manage');
  const { opening, openFile } = useLabelFile(() => boxLabelLink(order.id, box.id));
  const blocked = actions.busyId !== null || !online;
  const label = box.label;
  const target = { order, box };
  const named = order.boxes.length > 1;

  const canGet =
    canShip && box.status === 'waiting' && order.status !== 'pending' && !isLabelInProgress(box);

  return (
    <div
      className="space-y-2 rounded-lg border border-dashed p-3 text-sm"
      data-testid="label-panel"
    >
      <p className="flex items-center gap-2 font-medium">
        <Truck className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        {t('byCarrier')}
      </p>
      {label && isLabelInProgress(box) ? (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Spinner className="h-4 w-4" />
          {t(label.status === 'pending' ? 'state.pending' : 'state.buying')}
        </p>
      ) : null}
      {label && (label.status === 'bought' || label.status === 'void_pending') ? (
        <div className="space-y-1">
          <p className="break-words">
            {label.estDays === null
              ? t('carrierLine', { carrier: label.carrier, service: label.service })
              : t('carrierDays', {
                  carrier: label.carrier,
                  service: label.service,
                  days: label.estDays,
                })}
          </p>
          {label.trackingNo ? (
            <TrackingNumber number={label.trackingNo} url={box.trackingUrl} />
          ) : null}
          {label.status === 'bought' || (box.trackingEvents?.length ?? 0) > 0 ? (
            <CarrierTrackingHistory events={box.trackingEvents ?? []} locale={locale} />
          ) : null}
          {label.status === 'void_pending' ? (
            <p className="text-muted-foreground">{t('state.void_pending')}</p>
          ) : null}
        </div>
      ) : null}
      {label?.status === 'failed' && box.status === 'waiting' ? (
        <p role="alert" className="text-destructive">
          {t(`failure.${label.failureCode ?? 'unknown'}`)}
        </p>
      ) : null}
      {label?.status === 'voided' && box.status === 'waiting' ? (
        <p className="text-muted-foreground">{t('state.voided')}</p>
      ) : null}
      {label?.status === 'void_refused' ? (
        <p className="text-muted-foreground">{t('state.void_refused')}</p>
      ) : null}
      {!label && box.status === 'waiting' ? (
        <p className="text-muted-foreground">{t('state.none')}</p>
      ) : null}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {canGet ? (
          <Button
            onClick={() => actions.askLabel(target)}
            disabled={blocked}
            aria-label={named ? t('getNamed', { no: box.boxNo }) : undefined}
            className="min-h-11"
          >
            {label?.status === 'failed' ? t('tryAgain') : t('get')}
          </Button>
        ) : null}
        {canShip && label?.status === 'bought' && label.hasFile ? (
          <Button
            variant="outline"
            onClick={() => void openFile()}
            loading={opening}
            disabled={opening || !online}
            className="min-h-11 gap-1.5"
          >
            <ExternalLink className="h-4 w-4" aria-hidden />
            {t('open')}
          </Button>
        ) : null}
        {label?.status === 'bought' && !label.hasFile ? (
          <p className="text-muted-foreground">{t('fileComing')}</p>
        ) : null}
        {canShip && label?.status === 'bought' && box.status === 'packed' ? (
          <Button
            variant="outline"
            onClick={() => actions.askVoid(target)}
            disabled={blocked}
            loading={actions.busyId === box.id && actions.voiding !== null}
            aria-label={named ? t('voidNamed', { no: box.boxNo }) : undefined}
            className="min-h-11"
          >
            {t('voidLabel')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function formatScanTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

/** Tracking number with the link to the carrier's page. */
export function TrackingNumber({ number, url }: { number: string; url: string | null }) {
  const t = useTranslations('orders.labels');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="break-all text-muted-foreground">{t('tracking', { number })}</p>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-8 items-center gap-1 text-xs font-medium text-primary underline underline-offset-2 hover:opacity-80"
        >
          {t('trackOnCarrier')}
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </a>
      ) : null}
    </div>
  );
}

/** Last news and every scan, newest first. */
export function CarrierTrackingHistory({
  events,
  locale,
}: {
  events: SellerOrderBox['trackingEvents'];
  locale: string;
}) {
  const t = useTranslations('orders.labels');
  const latest = events[0];
  if (!latest) {
    return <p className="text-xs text-muted-foreground">{t('noNews')}</p>;
  }
  return (
    <div className="space-y-1 text-xs text-muted-foreground" data-testid="carrier-tracking">
      <p className="font-medium text-foreground">
        <span>{t(`trackingStatus.${latest.status}`)}</span>
        {' · '}
        <span>
          {t.rich('lastNews', {
            when: formatScanTime(latest.time, locale),
            time: (chunks) => <time dateTime={latest.time}>{chunks}</time>,
          })}
        </span>
      </p>
      <ul aria-label={t('scansLabel')} className="space-y-0.5 border-l pl-3">
        {events.map((ev, index) => {
          const place = [ev.city, ev.state, ev.country].filter(Boolean).join(', ');
          return (
            <li key={`${ev.time}-${ev.status}-${index}`} className="break-words">
              <time dateTime={ev.time}>{formatScanTime(ev.time, locale)}</time>
              {place ? ` · ${place}` : ''}
              {ev.substatus ? ` (${ev.substatus})` : ''}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
