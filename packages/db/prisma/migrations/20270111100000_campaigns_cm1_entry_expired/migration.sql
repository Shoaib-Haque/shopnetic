-- CM1: an application or invitation nobody decided before the campaign started (plan/49).
ALTER TYPE "promotion"."CampaignEntryStatus" ADD VALUE IF NOT EXISTS 'expired';
