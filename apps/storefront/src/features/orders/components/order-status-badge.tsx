'use client';

import { useTranslations } from 'next-intl';
import type { OrderStatus } from '@shopnetic/contracts';
import { StatusBadge } from '@shopnetic/ui';
import { ORDER_TONE } from '../order-status';

/**
 * The order's own badge. plan/51 DG-T3: an order whose parts are all digital reads "Ready"
 * (or "Confirming payment" / "Payment not completed"), never "Delivered".
 */
export function OrderStatusBadge({
  status,
  allDigital,
  className,
}: {
  status: OrderStatus;
  allDigital: boolean;
  className?: string;
}) {
  const tStatus = useTranslations('orders.status');
  const tDigital = useTranslations('common.digital');
  const digitalState =
    status === 'delivered' ? 'ready' : status === 'cancelled' ? 'cancelled' : 'waiting';
  return (
    <StatusBadge tone={ORDER_TONE[status]} {...(className ? { className } : {})}>
      {allDigital ? tDigital(`part.status.${digitalState}`) : tStatus(status)}
    </StatusBadge>
  );
}
