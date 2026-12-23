'use client';

import { ClientRecoRails } from './client-reco-rails';
import { RailAddButton } from './rail-add-button';

/**
 * plan/52 RC-T30: "Buy again" at the top of the Orders page — products bought before (paid, not
 * cancelled or refunded, no downloads or keys still owned, no one-time categories), newest first,
 * each with "Add to cart". Nothing when there are fewer than 4.
 */
export function OrdersBuyAgain({ locale }: { locale: string }) {
  return (
    <ClientRecoRails
      query={{ surface: 'orders' }}
      locale={locale}
      action={(product) => <RailAddButton product={product} />}
    />
  );
}
