'use client';

import type { SearchDocument } from '@shopnetic/contracts';
import { ClientRecoRails } from './client-reco-rails';
import { RailAddButton } from './rail-add-button';

/**
 * plan/52 RC-T30: "Buy again" at the top of the Orders page — products bought before (paid, not
 * cancelled or refunded, no downloads or keys still owned, no one-time categories), newest first,
 * each with "Add to cart". Nothing when there are fewer than 4.
 */
export function OrdersBuyAgain({
  locale,
  aisles = false,
}: {
  locale: string;
  /** The redesign (plan/54): colour tiles with their own plus button. */
  aisles?: boolean;
}) {
  return (
    <ClientRecoRails
      query={{ surface: 'orders' }}
      locale={locale}
      aisles={aisles}
      {...(aisles
        ? { className: 'aisle-inset' }
        : { action: (product: SearchDocument) => <RailAddButton product={product} /> })}
    />
  );
}
