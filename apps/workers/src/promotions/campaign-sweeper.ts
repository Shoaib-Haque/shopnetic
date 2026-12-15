import {
  localizedTextSchema,
  type CampaignNoticeChange,
  type CampaignSellerNoticePayload,
} from '@shopnetic/contracts';
import type { PlatformCampaign, Prisma, PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { emitCampaignPriceChanged } from '@shopnetic/payments';
import { emitAdminBell, type AdminBellPublisher } from '../payments/admin-bell.js';

export const CAMPAIGN_SWEEP_QUEUE_NAME = 'campaign-sweep';
export const CAMPAIGN_SWEEP_SCHEDULER_ID = 'campaign-sweep-every-minute';

export const CAMPAIGN_BELL_QUEUE_NAME = 'campaign-applications-bell';
export const CAMPAIGN_BELL_SCHEDULER_ID = 'campaign-applications-bell-daily';
export const CAMPAIGN_BELL_PATTERN = '0 9 * * *';

export interface CampaignSweepResult {
  scheduled: number;
  started: number;
  ended: number;
  failed: number;
}

/**
 * Every minute (plan/49 CM-T10): applications close, campaigns start and end. One transaction per
 * campaign that checks the status again under a lock, so a second worker or an admin change at the
 * same moment never moves it twice. A campaign whose whole run was missed starts and ends in one go.
 */
export async function sweepCampaigns(deps: {
  prisma: PrismaClient;
  logger: { warn(obj: Record<string, unknown>, msg: string): void };
  now?: Date;
}): Promise<CampaignSweepResult> {
  const now = deps.now ?? new Date();
  const result: CampaignSweepResult = { scheduled: 0, started: 0, ended: 0, failed: 0 };
  const due = await deps.prisma.platformCampaign.findMany({
    where: {
      OR: [
        { status: 'open', applicationsCloseAt: { lte: now } },
        { status: { in: ['open', 'scheduled'] }, startsAt: { lte: now } },
        { status: 'live', endsAt: { lte: now } },
      ],
    },
    orderBy: { startsAt: 'asc' },
    select: { id: true },
  });

  for (const { id } of due) {
    try {
      const moved = await deps.prisma.$transaction((tx) => move(tx, id, now));
      if (moved) result[moved] += 1;
    } catch (err) {
      result.failed += 1;
      deps.logger.warn(
        { campaignId: id, err: err instanceof Error ? err.message : String(err) },
        'campaign status move failed',
      );
    }
  }
  return result;
}

async function move(
  tx: Prisma.TransactionClient,
  id: string,
  now: Date,
): Promise<'scheduled' | 'started' | 'ended' | null> {
  await tx.$queryRaw`
    SELECT "id" FROM "promotion"."platform_campaign" WHERE "id" = ${id}::uuid FOR UPDATE
  `;
  const campaign = await tx.platformCampaign.findUnique({ where: { id } });
  if (!campaign) return null;
  const waiting = campaign.status === 'open' || campaign.status === 'scheduled';
  if (!waiting && campaign.status !== 'live') return null;
  const over = campaign.endsAt <= now;

  if (waiting && campaign.startsAt <= now) {
    const undecided = await tx.campaignEntry.findMany({
      where: { campaignId: id, status: { in: ['pending', 'invited'] } },
      select: { id: true, sellerId: true },
    });
    await tx.campaignEntry.updateMany({
      where: { id: { in: undecided.map((e) => e.id) } },
      data: { status: 'expired' },
    });
    await notice(tx, campaign, 'expired', undecided);
    if (!over) {
      const approved = await tx.campaignEntry.findMany({
        where: { campaignId: id, status: 'approved' },
        select: { id: true, sellerId: true },
      });
      const ids = approved.map((e) => e.id);
      await tx.campaignEntry.updateMany({
        where: { id: { in: ids }, liveFrom: null },
        data: { liveFrom: now },
      });
      await emitCampaignPriceChanged(tx, ids);
      await notice(tx, campaign, 'started', approved);
    }
    await tx.platformCampaign.update({
      where: { id },
      data: { status: over ? 'ended' : 'live' },
    });
    return over ? 'ended' : 'started';
  }
  if (campaign.status === 'live') {
    if (!over) return null;
    const on = await tx.campaignEntry.findMany({
      where: { campaignId: id, liveFrom: { not: null }, liveTo: null },
      select: { id: true },
    });
    const ids = on.map((e) => e.id);
    await tx.campaignEntry.updateMany({ where: { id: { in: ids } }, data: { liveTo: now } });
    await emitCampaignPriceChanged(tx, ids);
    await tx.platformCampaign.update({ where: { id }, data: { status: 'ended' } });
    return 'ended';
  }
  if (campaign.status === 'open' && campaign.applicationsCloseAt <= now) {
    await tx.platformCampaign.update({ where: { id }, data: { status: 'scheduled' } });
    return 'scheduled';
  }
  return null;
}

/** One `campaign.seller_notice` per shop (CM-T12). */
async function notice(
  tx: Prisma.TransactionClient,
  campaign: PlatformCampaign,
  change: CampaignNoticeChange,
  entries: { sellerId: string }[],
): Promise<void> {
  const sellers = await tx.seller.findMany({
    where: { id: { in: entries.map((e) => e.sellerId) } },
    select: { id: true, accountId: true },
  });
  for (const seller of sellers) {
    const payload: CampaignSellerNoticePayload = {
      accountId: seller.accountId,
      campaignId: campaign.id,
      campaignName: localizedTextSchema.parse(campaign.name).en ?? campaign.slug,
      change,
      count: entries.filter((e) => e.sellerId === seller.id).length,
    };
    await tx.sellerOutbox.create({
      data: {
        aggregateType: 'campaign',
        aggregateId: campaign.id,
        eventType: DomainEvent.CAMPAIGN_SELLER_NOTICE,
        payload,
      },
    });
  }
}

/** Daily admin bell (CM-T12): one alert per campaign with applications nobody decided yet. */
export async function alertWaitingApplications(
  prisma: PrismaClient,
  publisher: AdminBellPublisher,
): Promise<{ campaigns: number }> {
  const campaigns = await prisma.platformCampaign.findMany({
    where: { status: { in: ['open', 'scheduled'] }, entries: { some: { status: 'pending' } } },
    select: { id: true, slug: true, name: true },
  });
  for (const campaign of campaigns) {
    await emitAdminBell(
      publisher,
      {
        kind: 'campaign.applications_waiting',
        title: localizedTextSchema.parse(campaign.name).en ?? campaign.slug,
        link: `/campaigns/${campaign.id}`,
      },
      'queue:campaigns',
    );
  }
  return { campaigns: campaigns.length };
}

/** Admin is told when this share of the budget is spent (CM-P4). */
const BUDGET_WARNING_PERCENT = 80n;

/**
 * Admin bells for the budget (CM-T12, CM-T25): at 80 % and when it is used up, once per budget
 * amount (an admin budget change clears both marks). The mark is claimed first, so two workers
 * never ring twice. When both happen in the same minute only "used up" rings.
 */
export async function alertCampaignBudgets(
  prisma: PrismaClient,
  publisher: AdminBellPublisher,
  now = new Date(),
): Promise<{ warned: number; usedUp: number }> {
  const result = { warned: 0, usedUp: 0 };
  const campaigns = await prisma.platformCampaign.findMany({
    where: {
      status: 'live',
      platformShareBps: { gt: 0 },
      budgetMinor: { not: null },
      OR: [{ budgetWarnedAt: null }, { budgetUsedUpBellAt: null }],
    },
    select: {
      id: true,
      slug: true,
      name: true,
      budgetMinor: true,
      spentMinor: true,
      budgetWarnedAt: true,
      budgetUsedUpAt: true,
      budgetUsedUpBellAt: true,
    },
  });
  for (const c of campaigns) {
    const budget = c.budgetMinor ?? 0n;
    const usedUp = c.budgetUsedUpAt !== null && c.budgetUsedUpBellAt === null;
    const warn =
      c.budgetWarnedAt === null && c.spentMinor * 100n >= budget * BUDGET_WARNING_PERCENT;
    if (!usedUp && !warn) continue;
    // Raw on purpose: a bell must not move `updated_at` (the admin's edit guard). The budget is
    // compared again, so a change by admin at this moment is never marked as already told.
    const claimed = await prisma.$executeRaw`
      UPDATE "promotion"."platform_campaign"
      SET "budget_warned_at" = CASE WHEN ${warn} THEN ${now} ELSE "budget_warned_at" END,
          "budget_used_up_bell_at" = CASE WHEN ${usedUp} THEN ${now} ELSE "budget_used_up_bell_at" END
      WHERE "id" = ${c.id}::uuid
        AND "budget_minor" = ${budget}
        AND (NOT ${warn} OR "budget_warned_at" IS NULL)
        AND (NOT ${usedUp} OR "budget_used_up_bell_at" IS NULL)
    `;
    if (claimed === 0) continue;
    await emitAdminBell(
      publisher,
      {
        kind: usedUp ? 'campaign.budget_used_up' : 'campaign.budget_warning',
        title: localizedTextSchema.parse(c.name).en ?? c.slug,
        link: `/campaigns/${c.id}`,
      },
      'queue:campaigns',
    );
    result[usedUp ? 'usedUp' : 'warned'] += 1;
  }
  return result;
}
