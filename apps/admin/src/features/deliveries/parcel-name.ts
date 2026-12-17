import { useTranslations } from 'next-intl';
import type { DeliveryParcel } from '@shopnetic/contracts';

type NamedParcel = Pick<DeliveryParcel, 'orderNumber' | 'boxNo' | 'boxCount'>;

/** The order number, with "box 1 of 2" when the shop sends several boxes (plan/50 SH-T14). */
export function useParcelName(): (parcel: NamedParcel | null) => string {
  const t = useTranslations('deliveries');
  return (parcel) => {
    if (!parcel) return '';
    return parcel.boxCount > 1
      ? t('boxOfOrder', { number: parcel.orderNumber, no: parcel.boxNo, count: parcel.boxCount })
      : parcel.orderNumber;
  };
}
