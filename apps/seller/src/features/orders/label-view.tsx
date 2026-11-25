'use client';

import { useTranslations } from 'next-intl';
import type { SellerOrderDetail } from '@shopnetic/contracts';
import { Button, QrCode } from '@shopnetic/ui';
import { Printer } from 'lucide-react';
import { LoadOrder } from './order-loader';

/** One label per sheet; only the label itself is printed. Always black on white. */
export function LabelView({
  order,
  shopName,
}: {
  order: Pick<SellerOrderDetail, 'orderNumber' | 'buyerName' | 'buyerCity' | 'itemCount'> & {
    parcelCode: string;
  };
  shopName: string;
}) {
  const t = useTranslations('orders.label');
  return (
    <div className="mx-auto max-w-md space-y-6">
      <div className="print:hidden">
        <Button onClick={() => window.print()} className="min-h-11 gap-2">
          <Printer className="h-4 w-4" aria-hidden />
          {t('print')}
        </Button>
        <p className="mt-2 text-sm text-muted-foreground">{t('hint')}</p>
      </div>
      <section
        aria-label={t('title')}
        className="flex flex-col items-center gap-2 rounded-lg border-2 border-black bg-white p-6 text-center text-black"
      >
        <QrCode value={order.parcelCode} size={220} alt={t('qrAlt', { code: order.parcelCode })} />
        <p className="font-mono text-4xl font-bold tracking-widest">{order.parcelCode}</p>
        <p className="font-mono text-sm">{order.orderNumber}</p>
        <p className="break-words text-sm">{t('from', { shop: shopName })}</p>
        <p className="break-words text-sm">
          {t('to', { name: order.buyerName, city: order.buyerCity })}
        </p>
        <p className="text-sm">{t('items', { count: order.itemCount })}</p>
      </section>
    </div>
  );
}

export function LabelLoader({
  id,
  shopName,
  initialOrder,
}: {
  id: string;
  shopName: string;
  initialOrder: SellerOrderDetail | null;
}) {
  const t = useTranslations('orders');
  return (
    <LoadOrder id={id} initialOrder={initialOrder}>
      {(order) =>
        order.status === 'packed' && order.parcelCode ? (
          <LabelView order={{ ...order, parcelCode: order.parcelCode }} shopName={shopName} />
        ) : (
          <p role="alert">{t('errors.notFound')}</p>
        )
      }
    </LoadOrder>
  );
}
