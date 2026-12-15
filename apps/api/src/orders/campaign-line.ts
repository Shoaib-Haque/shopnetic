import { localizedTextSchema } from '@shopnetic/contracts';

/** Add to an order line query to fill {@link campaignLineView}. */
export const campaignEntrySelect = {
  select: { campaignPriceMinor: true, campaign: { select: { name: true } } },
} as const;

export interface CampaignLineSource {
  qty: number;
  unitPriceMinor: bigint;
  campaignEntryId?: string | null | undefined;
  campaignPlatformDiscountMinor?: bigint | undefined;
  campaignEntry?: { campaignPriceMinor: bigint; campaign: { name: unknown } } | null | undefined;
}

/**
 * The campaign part of an order line, for buyer, seller and admin (CM-T21). The line keeps only the
 * platform part; the seller part is the rest of the campaign discount, without codes and deals.
 */
export function campaignLineView(line: CampaignLineSource): {
  campaignEntryId: string | null;
  campaignName: string | null;
  campaignPlatformDiscountMinor: number;
  campaignSellerDiscountMinor: number;
} {
  const platform = line.campaignPlatformDiscountMinor ?? 0n;
  const entry = line.campaignEntry;
  const name = localizedTextSchema.safeParse(entry?.campaign.name);
  const discount = entry ? (line.unitPriceMinor - entry.campaignPriceMinor) * BigInt(line.qty) : 0n;
  return {
    campaignEntryId: line.campaignEntryId ?? null,
    campaignName: name.success ? (name.data.en ?? null) : null,
    campaignPlatformDiscountMinor: Number(platform),
    campaignSellerDiscountMinor: discount > platform ? Number(discount - platform) : 0,
  };
}
