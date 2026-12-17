import { useTranslations } from 'next-intl';
import type { AdminOrderBox } from '@shopnetic/contracts';
import { StatusBadge } from '@shopnetic/ui';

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
export function ParcelBoxes({ boxes }: { boxes: AdminOrderBox[] }) {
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
              <BoxFacts box={box} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
