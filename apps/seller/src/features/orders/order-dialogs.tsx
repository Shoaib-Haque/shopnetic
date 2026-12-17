'use client';

import { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  CANCEL_NOTE_MAX,
  RETURN_CONDITIONS,
  sellerCancelReasonSchema,
  type ReturnCondition,
  type SellerCancelReason,
} from '@shopnetic/contracts';
import {
  Button,
  Field,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@shopnetic/ui';
import { PrintLabelLink } from './status';
import type { OrderTarget, PackedOrder } from './use-order-actions';

/** Reason is required, a note too for "other" (plan/42 section 13, 1.4). */
export function CancelOrderDialog({
  target,
  busy,
  onClose,
  onCancelOrder,
}: {
  target: OrderTarget | null;
  busy: boolean;
  onClose: () => void;
  onCancelOrder: (target: OrderTarget, reason: SellerCancelReason, note: string) => void;
}) {
  const t = useTranslations('orders');
  const id = useId();
  const [reason, setReason] = useState<SellerCancelReason | null>(null);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const targetId = target?.box?.id ?? target?.order.id;
  const number = target?.order.orderNumber ?? '';
  const box = target?.box ?? null;

  useEffect(() => {
    setReason(null);
    setNote('');
    setTried(false);
  }, [targetId]);

  const noteMissing = reason === 'other' && note.trim() === '';
  const restocked = reason !== null && reason !== 'out_of_stock' && reason !== 'damaged';

  function submit() {
    setTried(true);
    if (!target || !reason || noteMissing || busy) return;
    onCancelOrder(target, reason, note.trim());
  }

  return (
    <Modal open={target !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="md" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>
            {box
              ? t('cancelDialog.titleBox', { no: box.boxNo, number })
              : t('cancelDialog.title', { number })}
          </ModalTitle>
          <ModalDescription>
            {t(box ? 'cancelDialog.bodyBox' : 'cancelDialog.body')}
          </ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-4">
          <Field
            label={t('cancelDialog.reason')}
            htmlFor={`${id}-reason`}
            error={tried && !reason ? t('cancelDialog.reasonRequired') : undefined}
          >
            <Select
              value={reason ?? ''}
              onValueChange={(v) => {
                const next = sellerCancelReasonSchema.safeParse(v);
                if (next.success) setReason(next.data);
              }}
              disabled={busy}
            >
              <SelectTrigger id={`${id}-reason`} invalid={tried && !reason} className="min-h-11">
                <SelectValue placeholder={t('cancelDialog.choose')} />
              </SelectTrigger>
              <SelectContent>
                {sellerCancelReasonSchema.options.map((r) => (
                  <SelectItem key={r} value={r}>
                    {t(`reason.${r}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            label={reason === 'other' ? t('cancelDialog.note') : t('cancelDialog.noteOptional')}
            htmlFor={`${id}-note`}
            hint={t('cancelDialog.noteHint', { count: note.length, max: CANCEL_NOTE_MAX })}
            error={tried && noteMissing ? t('cancelDialog.noteRequired') : undefined}
          >
            <textarea
              id={`${id}-note`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={CANCEL_NOTE_MAX}
              rows={3}
              disabled={busy}
              aria-invalid={tried && noteMissing}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-75 sm:text-sm"
            />
          </Field>
          {reason ? (
            <p className="text-xs text-muted-foreground">
              {restocked ? t('cancelDialog.restocked') : t('cancelDialog.notRestocked')}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} className="min-h-11">
            {t(box ? 'cancelDialog.keepBox' : 'cancelDialog.keep')}
          </Button>
          <Button
            variant="destructive"
            onClick={submit}
            loading={busy}
            disabled={busy}
            className="min-h-11"
          >
            {t(box ? 'cancelDialog.confirmBox' : 'cancelDialog.confirm')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/** The parcel came back: good units go back to stock, damaged ones do not (plan/42 OL-D9). */
export function ReceivedBackDialog({
  target,
  busy,
  onClose,
  onReceived,
}: {
  target: OrderTarget | null;
  busy: boolean;
  onClose: () => void;
  onReceived: (target: OrderTarget, condition: ReturnCondition) => void;
}) {
  const t = useTranslations('orders');
  const id = useId();
  const [condition, setCondition] = useState<ReturnCondition | null>(null);
  const [tried, setTried] = useState(false);
  const targetId = target?.box?.id ?? target?.order.id;
  const number = target?.order.orderNumber ?? '';
  const box = target?.box ?? null;

  useEffect(() => {
    setCondition(null);
    setTried(false);
  }, [targetId]);

  function submit() {
    setTried(true);
    if (target && condition && !busy) onReceived(target, condition);
  }

  return (
    <Modal open={target !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>
            {box
              ? t('receivedDialog.titleBox', { no: box.boxNo, number })
              : t('receivedDialog.title', { number })}
          </ModalTitle>
          <ModalDescription>{t('receivedDialog.body')}</ModalDescription>
        </ModalHeader>
        <ModalBody>
          <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-1 text-sm font-medium">{t('receivedDialog.condition')}</legend>
            {RETURN_CONDITIONS.map((c) => (
              <label
                key={c}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-muted"
              >
                <input
                  type="radio"
                  name={`${id}-condition`}
                  checked={condition === c}
                  onChange={() => setCondition(c)}
                  className="size-4 shrink-0 accent-primary"
                />
                {t(`receivedDialog.${c}`)}
              </label>
            ))}
            {tried && !condition ? (
              <p role="alert" className="text-sm text-destructive">
                {t('receivedDialog.required')}
              </p>
            ) : null}
          </fieldset>
        </ModalBody>
        <ModalFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} className="min-h-11">
            {t('receivedDialog.notYet')}
          </Button>
          <Button onClick={submit} loading={busy} disabled={busy} className="min-h-11">
            {t('receivedDialog.confirm')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/** Shown after packing: the label or the written code goes on the box, delivery staff scan or type it. */
export function ParcelCodeDialog({
  packed,
  locale,
  onClose,
}: {
  packed: PackedOrder | null;
  locale: string;
  onClose: () => void;
}) {
  const t = useTranslations('orders');
  const order = packed?.order;
  const boxes = packed?.boxes ?? [];
  return (
    <Modal open={packed !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>{t('packedDialog.title', { count: Math.max(1, boxes.length) })}</ModalTitle>
          <ModalDescription>{t('packedDialog.body')}</ModalDescription>
        </ModalHeader>
        <ModalBody>
          {boxes.length === 0 ? (
            <BigCode code={order?.parcelCode ?? null} />
          ) : (
            <ul className="space-y-3">
              {boxes.map((box) => (
                <li key={box.id} className="space-y-1">
                  <p className="text-sm font-medium">
                    {t('boxes.name', { no: box.boxNo, count: order?.boxes.length ?? 0 })}
                    {box.warehouseName ? (
                      <span className="font-normal text-muted-foreground">
                        {' · '}
                        {box.warehouseName}
                      </span>
                    ) : null}
                  </p>
                  <BigCode code={box.parcelCode} />
                </li>
              ))}
            </ul>
          )}
          {order ? (
            <div className="mt-2 text-center">
              <PrintLabelLink
                id={order.id}
                number={order.orderNumber}
                locale={locale}
                {...(boxes.length === 1 && boxes[0] ? { box: boxes[0] } : {})}
              />
            </div>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">
            {t(boxes.length === 0 ? 'packedDialog.later' : 'packedDialog.laterBoxes')}
          </p>
        </ModalBody>
        <ModalFooter>
          <Button onClick={onClose} className="min-h-11">
            {t('packedDialog.done')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function BigCode({ code }: { code: string | null }) {
  return (
    <p
      data-testid="parcel-code"
      className="rounded-lg border bg-muted/40 py-6 text-center font-mono text-4xl font-bold tracking-widest"
    >
      {code}
    </p>
  );
}
