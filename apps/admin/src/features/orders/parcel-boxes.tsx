import { useTranslations } from 'next-intl';
import type { AdminOrderBox } from '@shopnetic/contracts';
import { Button, StatusBadge } from '@shopnetic/ui';
import { CarrierBox } from './carrier-box';
import type { ParcelAction } from './parcel-action-dialog';
import { LocalTime } from '@/features/deliveries/local-time';

const BOX_TONE: Record<AdminOrderBox['status'], 'success' | 'warning' | 'danger' | 'neutral'> = {
  waiting: 'neutral',
  packed: 'warning',
  picked_up: 'warning',
  delivered: 'success',
  returning: 'danger',
  returned: 'danger',
  cancelled: 'danger',
};

type Flag = Pick<AdminOrderBox, 'flaggedAt' | 'flagCheckedAt'>;
type Facts = Pick<
  AdminOrderBox,
  'parcelCode' | 'assignedTo' | 'attempts' | 'receivedBy' | 'withoutCodeReason'
>;

export function FlagBadge({ box }: { box: Flag }) {
  const t = useTranslations('orders');
  return box.flaggedAt ? (
    <StatusBadge tone={box.flagCheckedAt ? 'neutral' : 'danger'}>
      {t(box.flagCheckedAt ? 'flagChecked' : 'flagged')}
    </StatusBadge>
  ) : null;
}

/** Code, staff member, visits and handover of one box. */
export function BoxFacts({ box }: { box: Facts }) {
  const t = useTranslations('orders');
  return (
    <>
      {box.parcelCode ? <p>{t('parcelCode', { code: box.parcelCode })}</p> : null}
      {box.assignedTo ? (
        <p className="break-words">{t('with', { name: box.assignedTo.email })}</p>
      ) : null}
      {box.attempts.map((a) => (
        <p key={a.attemptNo} className="break-words">
          {t('attempt', { no: a.attemptNo, reason: t(`attemptReasons.${a.reason}`) })}
          {a.note ? `: ${a.note}` : ''}
          {a.staffEmail ? ` · ${a.staffEmail}` : ''}
        </p>
      ))}
      {box.receivedBy ? (
        <p className="break-words">{t('receivedBy', { name: box.receivedBy })}</p>
      ) : null}
      {box.withoutCodeReason ? (
        <p className="break-words">{t('withoutCode', { reason: box.withoutCodeReason })}</p>
      ) : null}
    </>
  );
}

/** Every box of one shop's part, when there are several (plan/50 section 4.4). */
export function ParcelBoxes({
  boxes,
  shop,
  locale,
  money,
  disabled,
  retryingId,
  onAction,
  onRetryRefund,
  canManageShipping = false,
  onReload,
}: {
  boxes: AdminOrderBox[];
  shop: string;
  locale: string;
  money: (minor: number) => string;
  disabled: boolean;
  /** The box whose refund is being asked for again. */
  retryingId: string | null;
  onAction: (action: ParcelAction, box: AdminOrderBox) => void;
  onRetryRefund: (box: AdminOrderBox) => void;
  canManageShipping?: boolean;
  onReload?: () => void;
}) {
  const t = useTranslations('orders');
  return (
    <section aria-label={t('boxes.title')} className="space-y-2">
      <h3 className="font-semibold">{t('boxes.title')}</h3>
      <ul className="space-y-2">
        {boxes.map((box) => (
          <li
            key={box.id}
            data-testid={`box-${box.boxNo}`}
            className="space-y-1 rounded-lg border bg-muted/30 p-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {t('boxes.name', { no: box.boxNo, count: boxes.length })}
              </span>
              <StatusBadge tone={BOX_TONE[box.status]}>
                {t(`boxes.status.${box.status}`)}
              </StatusBadge>
              {box.late ? <StatusBadge tone="danger">{t('late')}</StatusBadge> : null}
              <FlagBadge box={box} />
            </div>
            {box.warehouseName ? (
              <p className="break-words text-muted-foreground">
                {t('boxes.warehouse', { name: box.warehouseName })}
              </p>
            ) : null}
            <ul>
              {box.items.map((item) => (
                <li key={item.lineId} className="break-words">
                  {item.qty} × {item.title}
                </li>
              ))}
            </ul>
            <div className="space-y-1 text-muted-foreground">
              {box.status === 'waiting' && box.packBy ? (
                <p>
                  {t('shipBy')} <LocalTime iso={box.packBy} locale={locale} />
                </p>
              ) : null}
              <BoxFacts box={box} />
              <CarrierBox
                box={box}
                shop={shop}
                canManage={canManageShipping && onReload !== undefined}
                disabled={disabled}
                onSwitched={() => onReload?.()}
              />
              {box.cancelledBy && box.cancelReason ? (
                <p>
                  {t('cancelledBy', {
                    by: t(`actors.${box.cancelledBy}`),
                    reason: t(`cancel.reasons.${box.cancelReason}`),
                  })}
                </p>
              ) : null}
              {box.refund ? (
                <p className={box.refundFailed ? 'font-medium text-destructive' : undefined}>
                  {t(
                    `refund.${box.refundFailed ? 'failed' : box.refund.done ? 'succeeded' : 'pending'}`,
                    { amount: money(box.refund.amountMinor) },
                  )}
                </p>
              ) : null}
            </div>
            {box.canCancel || box.canSendBack || box.refundFailed ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {box.refundFailed ? (
                  <Button
                    variant="outline"
                    onClick={() => onRetryRefund(box)}
                    loading={retryingId === box.id}
                    disabled={disabled}
                    aria-label={t('boxes.refundAgainNamed', { no: box.boxNo, shop })}
                    className="min-h-11"
                  >
                    {t('boxes.refundAgain')}
                  </Button>
                ) : null}
                {box.canCancel ? (
                  <Button
                    variant="outline"
                    onClick={() => onAction('cancel', box)}
                    disabled={disabled}
                    aria-label={t('cancel.titleBox', { no: box.boxNo, shop })}
                    className="min-h-11"
                  >
                    {t('cancel.submitBox')}
                  </Button>
                ) : null}
                {box.canSendBack ? (
                  <Button
                    variant="outline"
                    onClick={() => onAction('sendBack', box)}
                    disabled={disabled}
                    aria-label={t('sendBack.titleBox', { no: box.boxNo, shop })}
                    className="min-h-11"
                  >
                    {t('sendBack.open')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
