import { RECO_EXCLUDE_MAX, type RecoRail } from '@shopnetic/contracts';
import { fetchRecoRails } from '../server/fetch-rails';
import { AddBothButton } from './add-both-button';
import { ClientRecoRails } from './client-reco-rails';
import { CompareTable } from './compare-table';
import { ServerRecoRails } from './server-reco-rails';

/** The product page rails that are the same for every visitor (RC-T32 order); streamed. */
const SERVER_PDP_RAILS: RecoRail[] = [
  'bought_together',
  'also_bought',
  'also_viewed',
  'more_from_seller',
  'best_in_category',
];

interface PdpSuggestionsProps {
  productId: string;
  locale: string;
  /** The redesign (plan/54). */
  aisles?: boolean;
  /** This page's buy box offer, for "Add both to cart"; absent when nothing can be bought. */
  buyBox?: { offerId: string; priceMinor: number; currency: string } | undefined;
}

/**
 * plan/52 RC-T32: Frequently bought together (+ "Add both to cart"), Compare with similar items,
 * Customers also bought, Customers who viewed this also viewed, More from this seller, Best sellers
 * in <category>, Recently viewed. The shared rails stream from the server; compare and Recently
 * viewed load in the browser, since they need the buyer (delivery address, account history).
 * Recently viewed leaves out what the rails above already show (RC-T23).
 */
export async function PdpSuggestions({
  productId,
  locale,
  aisles = false,
  buyBox,
}: PdpSuggestionsProps) {
  const rails = await fetchRecoRails({ surface: 'pdp', productId, rails: SERVER_PDP_RAILS });
  const together = rails.find((r) => r.rail === 'bought_together');
  const rest = rails.filter((r) => r.rail !== 'bought_together');
  const shown = rails.flatMap((r) => r.products.map((p) => p.productId)).slice(0, RECO_EXCLUDE_MAX);
  const partner = together?.products.find(
    (p) => p.buyBoxWinnerOfferId && p.buyBoxPriceMinor != null,
  );

  return (
    <div className="space-y-6">
      {together && (
        <div className="space-y-3">
          <ServerRecoRails rails={[together]} surface="pdp" locale={locale} />
          {buyBox && partner?.buyBoxWinnerOfferId && partner.buyBoxPriceMinor != null && (
            <AddBothButton
              offerIds={[buyBox.offerId, partner.buyBoxWinnerOfferId]}
              partnerTitle={partner.title}
              totalMinor={buyBox.priceMinor + partner.buyBoxPriceMinor}
              currency={buyBox.currency}
              locale={locale}
            />
          )}
        </div>
      )}
      <CompareTable productId={productId} locale={locale} />
      <ServerRecoRails rails={rest} surface="pdp" locale={locale} />
      <ClientRecoRails
        query={{
          surface: 'pdp',
          productId,
          rails: ['recently_viewed'],
          ...(shown.length > 0 ? { exclude: shown } : {}),
        }}
        locale={locale}
        aisles={aisles}
      />
    </div>
  );
}
