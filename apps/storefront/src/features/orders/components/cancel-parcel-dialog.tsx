'use client';

import { useEffect, useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  CANCEL_NOTE_MAX,
  buyerCancelReasonSchema,
  formatMoney,
  type BuyerCancelReason,
  type BuyerOrderBox,
  type SubOrderView,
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

/**
 * What cancelling means for the money: the card is not charged (or there is nothing to pay in
 * cash), and the part paid from the Shopnetic wallet goes back to it (plan/47 RT4).
 */
function cancelBody(
  t: ReturnType<typeof useTranslations<'orders.detail.cancel'>>,
  parcel: SubOrderView | null,
  isCard: boolean,
  locale: string,
): string {
  const walletMinor = parcel?.walletPaidMinor ?? 0;
  if (!parcel || walletMinor <= 0) return isCard ? t('bodyCard') : t('bodyCod');
  const amount = formatMoney(walletMinor, 'USD', locale);
  if (walletMinor >= parcel.totalMinor) return t('bodyWallet', { amount });
  return isCard ? t('bodyCardWallet', { amount }) : t('bodyCodWallet', { amount });
}

/** A seller's parcel, or one box of it that is late (plan/50 SH3). */
export interface CancelTarget {
  parcel: SubOrderView;
  box: BuyerOrderBox | null;
}

/** Reason required, note optional; says that nothing is charged (owner decision 2026-11-25). */
export function CancelParcelDialog({
  target,
  isCard,
  hasOthers,
  busy,
  error,
  onClose,
  onCancelParcel,
}: {
  target: CancelTarget | null;
  isCard: boolean;
  hasOthers: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onCancelParcel: (target: CancelTarget, reason: BuyerCancelReason, note: string) => void;
}) {
  const t = useTranslations('orders.detail.cancel');
  const locale = useLocale();
  const id = useId();
  const [reason, setReason] = useState<BuyerCancelReason | null>(null);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const parcel = target?.parcel ?? null;
  const box = target?.box ?? null;
  const targetId = box?.id ?? parcel?.id;

  useEffect(() => {
    setReason(null);
    setNote('');
    setTried(false);
  }, [targetId]);

  const submit = () => {
    setTried(true);
    if (!target || !reason || busy) return;
    onCancelParcel(target, reason, note.trim());
  };

  return (
    <Modal open={target !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="md" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>
            {box
              ? t('titleBox', { no: box.boxNo, seller: parcel?.sellerName ?? '' })
              : t('title', { seller: parcel?.sellerName ?? '' })}
          </ModalTitle>
          <ModalDescription>
            {box ? t('bodyBox') : cancelBody(t, parcel, isCard, locale)}
            {hasOthers && !box ? ` ${t('others')}` : ''}
          </ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-4">
          <Field
            label={t('reason')}
            htmlFor={`${id}-reason`}
            error={tried && !reason ? t('reasonRequired') : undefined}
          >
            <Select
              value={reason ?? ''}
              onValueChange={(v) => {
                const next = buyerCancelReasonSchema.safeParse(v);
                if (next.success) setReason(next.data);
              }}
              disabled={busy}
            >
              <SelectTrigger id={`${id}-reason`} invalid={tried && !reason} className="min-h-11">
                <SelectValue placeholder={t('choose')} />
              </SelectTrigger>
              <SelectContent>
                {buyerCancelReasonSchema.options
                  .filter((r) => r !== 'late' || parcel?.late || box?.late)
                  .map((r) => (
                    <SelectItem key={r} value={r}>
                      {t(`reasons.${r}`)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            label={t('note')}
            htmlFor={`${id}-note`}
            hint={t('noteHint', { count: note.length, max: CANCEL_NOTE_MAX })}
          >
            <textarea
              id={`${id}-note`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={CANCEL_NOTE_MAX}
              rows={3}
              disabled={busy}
              className="w-full rounded-control border border-input bg-background px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-75 sm:text-body-sm"
            />
          </Field>
          {error ? (
            <p role="alert" className="text-body-sm text-destructive">
              {error}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} className="min-h-11">
            {t(box ? 'keepBox' : 'keep')}
          </Button>
          <Button
            variant="destructive"
            onClick={submit}
            loading={busy}
            disabled={busy}
            className="min-h-11"
          >
            {t(box ? 'confirmBox' : 'confirm')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
