import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PrismaClient,
  type CampaignEntryStatus,
  type CampaignStatus,
  type Prisma,
} from '@shopnetic/db';
import { buildCampaignDispatchJobs } from './campaign-dispatch.js';
import { recalculateBuybox } from '../catalog-import/recalculate-buybox.js';
import { nextCampaignTime, nextSaleTime, sweepAgainAt } from './exact-sweep.js';
import {
  alertCampaignBudgets,
  alertWaitingApplications,
  sweepCampaigns,
} from './campaign-sweeper.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const HOUR = 3_600_000;

describe.skipIf(!hasDb)('campaign sweeper (plan/49 CM-T10)', () => {
  const prisma = new PrismaClient();
  const logger = { warn: vi.fn() };
  const now = new Date();
  const from = (hours: number): Date => new Date(now.getTime() + hours * HOUR);
  // Prisma reads `undefined` in a filter as "no filter", so a failed setup must not reach a cleanup
  // that deletes by id: the ids start as values that match nothing.
  let staffId: string = randomUUID();
  let accountId: string = randomUUID();
  let sellerId: string = randomUUID();

  const clean = async (): Promise<void> => {
    await prisma.sellerOutbox.deleteMany({ where: { eventType: 'campaign.seller_notice' } });
    await prisma.campaignEntry.deleteMany({ where: { sellerId } });
    await prisma.platformCampaign.deleteMany({ where: { createdBy: staffId } });
  };
  beforeAll(async () => {
    const account = async (plane: 'staff' | 'marketplace') =>
      (
        await prisma.account.create({
          data: { email: `cm1-sweep-${randomUUID()}@test.local`, plane },
        })
      ).id;
    staffId = await account('staff');
    accountId = await account('marketplace');
    const seller = await prisma.seller.create({
      data: { accountId, legalName: 'CM1 Sweep', country: 'US', status: 'approved' },
    });
    sellerId = seller.id;
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await prisma.offer.deleteMany({ where: { sellerId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    await prisma.account.deleteMany({ where: { id: { in: [staffId, accountId] } } });
    await prisma.$disconnect();
  });

  async function campaign(
    status: CampaignStatus,
    hours: { close: number; start: number; end: number },
    statuses: CampaignEntryStatus[] = [],
  ): Promise<string> {
    const dates = { startsAt: from(hours.start), endsAt: from(hours.end) };
    const { id } = await prisma.platformCampaign.create({
      data: {
        ...dates,
        slug: `cm1-sweep-${randomUUID()}`,
        type: 'event',
        status,
        name: { en: 'Sweep sale' },
        applicationsCloseAt: from(hours.close),
        minDiscountBps: 1000,
        createdBy: staffId,
      },
    });
    for (const s of statuses) {
      const offer = await prisma.offer.create({
        data: { sellerId, variantId: randomUUID(), priceMinor: 2000n, currency: 'USD' },
      });
      await prisma.campaignEntry.create({
        data: {
          ...dates,
          campaignId: id,
          offerId: offer.id,
          sellerId,
          status: s,
          origin: s === 'invited' ? 'invited' : 'applied',
          campaignPriceMinor: 1800n,
          referencePriceMinor: 2000n,
        },
      });
    }
    return id;
  }
  const statusOf = async (id: string) =>
    (await prisma.platformCampaign.findUniqueOrThrow({ where: { id } })).status;
  const notices = async () =>
    prisma.sellerOutbox.findMany({
      where: { eventType: 'campaign.seller_notice' },
      orderBy: { id: 'asc' },
    });

  it('closes applications, starts and ends on time, and leaves the rest alone', async () => {
    const closing = await campaign('open', { close: -1, start: 5, end: 9 });
    const starting = await campaign('scheduled', { close: -5, start: -1, end: 9 });
    const ending = await campaign('live', { close: -9, start: -5, end: -1 });
    const missed = await campaign('open', { close: -9, start: -5, end: -1 });
    const early = await campaign('open', { close: 1, start: 5, end: 9 });
    const draft = await campaign('draft', { close: -9, start: -5, end: -1 });
    await sweepCampaigns({ prisma, logger, now });
    expect(
      await Promise.all([closing, starting, ending, missed, early, draft].map(statusOf)),
    ).toEqual(['scheduled', 'live', 'ended', 'ended', 'open', 'draft']);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('runs once more at the exact start or end within the minute, not for later ones (RV-56)', async () => {
    const seconds = (n: number) => n / 3600;
    const add = vi.fn().mockResolvedValue(undefined);
    await campaign('scheduled', { close: -5, start: 2, end: 9 });
    await campaign('draft', { close: -5, start: seconds(5), end: 9 });
    const base = await nextCampaignTime(prisma, now);
    expect(await sweepAgainAt({ add }, base, now)).toBe(false);
    await campaign('live', { close: -9, start: -5, end: seconds(40) });
    await campaign('scheduled', { close: -5, start: seconds(25), end: 9 });

    const next = await nextCampaignTime(prisma, now);
    expect(next).toEqual(from(seconds(25)));
    expect(await sweepAgainAt({ add }, next, now)).toBe(true);
    expect(add).toHaveBeenCalledTimes(1);
    const { delay, jobId } = add.mock.calls[0]?.[2] as { delay: number; jobId: string };
    expect(delay).toBeGreaterThanOrEqual(25_000);
    expect(delay).toBeLessThan(25_100);
    expect(jobId).not.toContain(':');
    expect(await nextCampaignTime(prisma, from(seconds(25)))).toEqual(from(seconds(40)));
  });

  it('runs once more at the exact time of an offer sale (RV-56)', async () => {
    const at = new Date('2001-05-05T10:00:30.000Z');
    await prisma.offer.create({
      data: {
        sellerId,
        variantId: randomUUID(),
        priceMinor: 2000n,
        salePriceMinor: 1500n,
        saleStartsAt: at,
        saleEndsAt: new Date('2001-05-06T10:00:00.000Z'),
        currency: 'USD',
      },
    });
    expect(await nextSaleTime(prisma, new Date('2001-05-05T10:00:00.000Z'))).toEqual(at);
    expect(await nextSaleTime(prisma, at)).toBeNull();
    expect(await nextSaleTime(prisma, new Date('2001-05-06T09:59:10.000Z'))).toEqual(
      new Date('2001-05-06T10:00:00.000Z'),
    );
  });

  it('marks when each price was on, and a campaign that never went live leaves none (CM-T18, T27)', async () => {
    const started = await campaign('scheduled', { close: -5, start: -1, end: 9 }, ['approved']);
    const ended = await campaign('live', { close: -9, start: -5, end: -1 }, ['approved']);
    const missed = await campaign('scheduled', { close: -9, start: -5, end: -1 }, ['approved']);
    await prisma.campaignEntry.updateMany({
      where: { campaignId: ended },
      data: { liveFrom: from(-5) },
    });
    await sweepCampaigns({ prisma, logger, now });
    const window = async (campaignId: string) =>
      prisma.campaignEntry.findFirstOrThrow({
        where: { campaignId },
        select: { liveFrom: true, liveTo: true },
      });
    expect(await window(started)).toEqual({ liveFrom: now, liveTo: null });
    expect(await window(ended)).toEqual({ liveFrom: from(-5), liveTo: now });
    expect(await window(missed)).toEqual({ liveFrom: null, liveTo: null });
  });

  it('expires undecided entries at the start and tells the shop once per change', async () => {
    const id = await campaign('scheduled', { close: -5, start: -1, end: 9 }, [
      'approved',
      'approved',
      'pending',
      'invited',
    ]);
    // Two workers at the same minute.
    await Promise.all([
      sweepCampaigns({ prisma, logger, now }),
      sweepCampaigns({ prisma, logger, now }),
    ]);
    const entries = await prisma.campaignEntry.groupBy({
      by: ['status'],
      where: { campaignId: id },
      _count: { _all: true },
    });
    expect(Object.fromEntries(entries.map((e) => [e.status, e._count._all]))).toEqual({
      approved: 2,
      expired: 2,
    });
    const rows = await notices();
    expect(rows.map((r) => r.payload)).toMatchObject([
      { change: 'expired', count: 2, accountId, campaignName: 'Sweep sale' },
      { change: 'started', count: 2, accountId },
    ]);
    const [row] = rows;
    if (!row) throw new Error('no notice');
    expect(
      buildCampaignDispatchJobs({
        id: row.id,
        eventType: row.eventType,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        payload: row.payload,
        schema: 'seller',
      } as never),
    ).toEqual([
      {
        eventId: row.id,
        eventKey: 'seller.campaign_update',
        accountIds: [accountId],
        payload: {
          campaignName: 'Sweep sale',
          _inAppPayload: {
            campaignId: id,
            campaignName: 'Sweep sale',
            count: 2,
            campaignChange: 'expired',
          },
        },
      },
    ]);
  });

  it('the daily bell names each campaign with waiting applications', async () => {
    const waiting = await campaign('open', { close: 1, start: 5, end: 9 }, ['pending']);
    await campaign('open', { close: 1, start: 5, end: 9 }, ['approved']);
    const publish = vi.fn().mockResolvedValue(1);
    await alertWaitingApplications(prisma, { publish });
    const ours = publish.mock.calls.filter((c) => String(c[1]).includes('Sweep sale'));
    expect(ours).toHaveLength(1);
    expect(JSON.parse(String(ours[0]?.[1]))).toMatchObject({
      room: 'queue:campaigns',
      data: { kind: 'campaign.applications_waiting', link: `/campaigns/${waiting}` },
    });
  });

  const priceEvents = async (campaignId: string): Promise<number> => {
    const entries = await prisma.campaignEntry.findMany({ where: { campaignId } });
    return prisma.inventoryOutbox.count({
      where: {
        aggregateId: { in: entries.map((e) => e.offerId) },
        eventType: 'campaign.offer_price_changed',
      },
    });
  };

  it('CM2b: start and end write one price event per approved offer, a missed campaign none', async () => {
    const id = await campaign('scheduled', { close: -5, start: -1, end: 9 }, [
      'approved',
      'pending',
    ]);
    const missed = await campaign('scheduled', { close: -9, start: -5, end: -1 }, ['approved']);
    await sweepCampaigns({ prisma, logger, now });
    await sweepCampaigns({ prisma, logger, now });
    expect(await priceEvents(id)).toBe(1);
    expect(await priceEvents(missed)).toBe(0);
    await sweepCampaigns({ prisma, logger, now: from(10) });
    expect(await priceEvents(id)).toBe(2);
  });

  it('CM2b: the worker buy box follows the campaign price in every state', async () => {
    const variantId = randomUUID();
    const id = await campaign('live', { close: -5, start: -1, end: 9 });
    const offer = await prisma.offer.create({
      data: { sellerId, variantId, priceMinor: 2000n, currency: 'USD' },
    });
    const warehouse = await prisma.warehouse.create({
      data: { sellerId, name: 'CM2b', isDefault: true, address: {} },
    });
    await prisma.stock.create({
      data: { offerId: offer.id, warehouseId: warehouse.id, onHand: 5 },
    });
    const { id: entryId } = await prisma.campaignEntry.create({
      data: {
        campaignId: id,
        startsAt: from(-1),
        endsAt: from(9),
        offerId: offer.id,
        sellerId,
        status: 'approved',
        origin: 'applied',
        campaignPriceMinor: 1500n,
        referencePriceMinor: 2000n,
        fundingBaseMinor: 2000n,
        liveFrom: from(-1),
        dealQty: 1,
      },
    });
    const price = async (): Promise<number> => {
      await recalculateBuybox(prisma, variantId);
      const box = await prisma.buybox.findUniqueOrThrow({ where: { variantId } });
      return Number(box.winningPriceMinor);
    };
    expect(await price()).toBe(1500);
    await prisma.campaignEntry.update({
      where: { id: entryId },
      data: { status: 'sold_out', soldQty: 1, liveTo: now },
    });
    expect(await price()).toBe(2000);
    await prisma.campaignEntry.update({
      where: { id: entryId },
      data: { status: 'approved', soldQty: 0, liveTo: null },
    });
    expect(await price()).toBe(1500);
    await prisma.campaignEntry.update({ where: { id: entryId }, data: { liveTo: now } });
    expect(await price()).toBe(2000);
    await prisma.buybox.deleteMany({ where: { variantId } });
    await prisma.stock.deleteMany({ where: { offerId: offer.id } });
    await prisma.warehouse.deleteMany({ where: { id: warehouse.id } });
  });

  it('CM2b: budget bells ring once per budget amount, also with two workers', async () => {
    const id = await campaign('live', { close: -9, start: -5, end: 9 });
    const set = (data: Prisma.PlatformCampaignUpdateInput) =>
      prisma.platformCampaign.update({ where: { id }, data });
    const bells = async (): Promise<string[]> => {
      const publish = vi.fn().mockResolvedValue(1);
      await Promise.all([
        alertCampaignBudgets(prisma, { publish }, now),
        alertCampaignBudgets(prisma, { publish }, now),
      ]);
      return publish.mock.calls.map((c) => String(c[1])).filter((m) => m.includes(id));
    };
    const { updatedAt } = await set({
      platformShareBps: 3000,
      budgetMinor: 1000n,
      spentMinor: 799n,
    });
    expect(await bells()).toEqual([]);
    await prisma.$executeRaw`UPDATE promotion.platform_campaign SET spent_minor = 800 WHERE id = ${id}::uuid`;
    const [first, ...rest] = await bells();
    expect(rest).toEqual([]);
    expect(JSON.parse(first ?? '{}')).toMatchObject({
      room: 'queue:campaigns',
      data: { kind: 'campaign.budget_warning', link: `/campaigns/${id}` },
    });
    expect(await bells()).toEqual([]);
    // A bell does not make the admin's open form stale.
    expect((await prisma.platformCampaign.findUniqueOrThrow({ where: { id } })).updatedAt).toEqual(
      updatedAt,
    );
    await set({ spentMinor: 1000n, budgetUsedUpAt: now });
    expect((await bells()).map((m) => JSON.parse(m).data.kind)).toEqual([
      'campaign.budget_used_up',
    ]);
    expect(await bells()).toEqual([]);
    // Admin raises the budget: both marks are cleared, 80 % of the new amount rings again.
    await set({
      budgetMinor: 2000n,
      spentMinor: 1600n,
      budgetUsedUpAt: null,
      budgetWarnedAt: null,
      budgetUsedUpBellAt: null,
    });
    expect(await bells()).toHaveLength(1);
  });
});
