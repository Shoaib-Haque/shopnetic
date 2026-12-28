import type { CampaignType, PublicSlotHeroSlide } from '@shopnetic/contracts';

export interface SlideCountdown {
  targetAt: string;
  type: CampaignType;
  mode: 'starts' | 'ends';
}

/** What a home banner counts down to: the start of its campaign, then the end (plan/49 CM-T46). */
export function slideCountdown(
  campaign: PublicSlotHeroSlide['campaign'],
  now = Date.now(),
): SlideCountdown | null {
  if (!campaign) return null;
  const starts = Date.parse(campaign.startsAt) > now;
  return {
    targetAt: starts ? campaign.startsAt : campaign.endsAt,
    type: campaign.type,
    mode: starts ? 'starts' : 'ends',
  };
}
