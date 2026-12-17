'use client';

import { useTranslations } from 'next-intl';
import type { SellerOrderDetail } from '@shopnetic/contracts';
import { Button, QrCode } from '@shopnetic/ui';
import { Printer } from 'lucide-react';
import { labelBoxes, type LabelBox } from './boxes';
import { LoadOrder } from './order-loader';

/** One label per sheet; only the labels are printed. Always black on white. */
export function LabelView({
  order,
  labels,
  shopName,
}: {
  order: Pick<SellerOrderDetail, 'orderNumber' | 'buyerName' | 'buyerCity' | 'boxes'>;
  labels: LabelBox[];
  shopName: string;
}) {
  const t = useTranslations('orders.label');
  const tBox = useTranslations('orders.boxes');
  return (
    <div className="mx-auto max-w-md space-y-6 print:space-y-0">
      <div className="print:hidden">
        <Button onClick={() => window.print()} className="min-h-11 gap-2">
          <Printer className="h-4 w-4" aria-hidden />
          {t('print')}
        </Button>
        <p className="mt-2 text-sm text-muted-foreground">{t('hint')}</p>
      </div>
      {labels.map((label) => (
        <section
          key={label.key}
          aria-label={t('title')}
          className="flex break-inside-avoid flex-col items-center gap-2 rounded-lg border-2 border-black bg-white p-6 text-center text-black print:break-after-page print:last:break-after-auto"
        >
          <QrCode
            value={label.parcelCode}
            size={220}
            alt={t('qrAlt', { code: label.parcelCode })}
          />
          <p className="font-mono text-4xl font-bold tracking-widest">{label.parcelCode}</p>
          {label.boxNo === null ? null : (
            <p className="text-sm font-semibold">
              {tBox('name', { no: label.boxNo, count: order.boxes.length })}
            </p>
          )}
          <p className="font-mono text-sm">{order.orderNumber}</p>
          <p className="break-words text-sm">{t('from', { shop: shopName })}</p>
          <p className="break-words text-sm">
            {t('to', { name: order.buyerName, city: order.buyerCity })}
          </p>
          <p className="text-sm">{t('items', { count: label.itemCount })}</p>
        </section>
      ))}
    </div>
  );
}

export function LabelLoader({
  id,
  boxId,
  shopName,
  initialOrder,
}: {
  id: string;
  /** Without it: every box that waits for pickup. */
  boxId: string | undefined;
  shopName: string;
  initialOrder: SellerOrderDetail | null;
}) {
  const t = useTranslations('orders');
  return (
    <LoadOrder id={id} initialOrder={initialOrder}>
      {(order) => {
        const labels = labelBoxes(order, boxId);
        return labels.length > 0 ? (
          <LabelView order={order} labels={labels} shopName={shopName} />
        ) : (
          <p role="alert">{t('errors.notFound')}</p>
        );
      }}
    </LoadOrder>
  );
}
