import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  catchUpOfferPrice,
  lowestRecentPriceMinor,
  offersAtLowestRecentPrice,
  Prisma,
  PrismaClient,
  recordOfferPrice,
} from '@shopnetic/db';

const hasDb = Boolean(process.env.DATABASE_URL);
const day = (n: number): Date => new Date(Date.UTC(2027, 0, 1) + n * 86_400_000);
const after = (d: Date, ms: number): Date => new Date(d.getTime() + ms);

/** plan/49 CM0. Every test runs in a transaction that is rolled back. */
describe.skipIf(!hasDb)('Campaigns CM0 foundation (integration)', () => {
  const prisma = new PrismaClient();
  let offerId: string;
  // A value that matches nothing: `undefined` in a Prisma filter would delete every row below.
  let sellerId: string = randomUUID();
  let staffId: string;

  const accountIds: string[] = [];

  beforeAll(async () => {
    const account = async (plane: 'staff' | 'marketplace'): Promise<string> => {
      const email = `cm0-${plane}-${randomUUID()}@test.local`;
      const { id } = await prisma.account.create({ data: { email, plane } });
      accountIds.push(id);
      return id;
    };
    staffId = await account('staff');
    const seller = await prisma.seller.create({
      data: {
        accountId: await account('marketplace'),
        legalName: 'CM0 Test Seller',
        country: 'US',
        status: 'approved',
      },
    });
    sellerId = seller.id;
    const offer = await prisma.offer.create({
      data: { sellerId, variantId: randomUUID(), priceMinor: 2000n, currency: 'USD' },
    });
    offerId = offer.id;
  });
  afterAll(async () => {
    await prisma.offer.deleteMany({ where: { sellerId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    await prisma.account.deleteMany({ where: { id: { in: accountIds } } });
    await prisma.$disconnect();
  });

  class Rollback extends Error {}
  async function inTx(fn: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
    await prisma
      .$transaction(async (tx) => {
        await fn(tx);
        throw new Rollback();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Rollback)) throw err;
      });
  }

  describe('offer price history', () => {
    /** Starts the offer at 2000 on day 0 with an empty history. */
    async function start(tx: Prisma.TransactionClient): Promise<void> {
      await tx.offerPriceHistory.deleteMany({ where: { offerId } });
      await tx.offer.update({
        where: { id: offerId },
        data: { priceMinor: 2000n, salePriceMinor: null, saleStartsAt: null, saleEndsAt: null },
      });
      await recordOfferPrice(tx, offerId, day(0));
    }
    async function change(
      tx: Prisma.TransactionClient,
      at: Date,
      data: Prisma.OfferUpdateInput,
    ): Promise<void> {
      await catchUpOfferPrice(tx, offerId, at);
      await tx.offer.update({ where: { id: offerId }, data });
      await recordOfferPrice(tx, offerId, at);
    }
    const rows = async (tx: Prisma.TransactionClient) =>
      (await tx.offerPriceHistory.findMany({ where: { offerId }, orderBy: { fromAt: 'asc' } })).map(
        (r) => [Number(r.priceMinor), r.fromAt, r.toAt],
      );

    it('records a price change and nothing when the price stays', () =>
      inTx(async (tx) => {
        await start(tx);
        await change(tx, day(1), { handlingDays: 2 });
        await change(tx, day(2), { priceMinor: 1800n });
        expect(await rows(tx)).toEqual([
          [2000, day(0), day(2)],
          [1800, day(2), null],
        ]);
      }));

    it('records a sale window at its own edges, however late the sweeper runs, once', () =>
      inTx(async (tx) => {
        await start(tx);
        const sale = { salePriceMinor: 1500n, saleStartsAt: day(3), saleEndsAt: day(4) };
        await change(tx, day(1), sale);
        await catchUpOfferPrice(tx, offerId, day(9));
        await catchUpOfferPrice(tx, offerId, day(9));
        expect(await rows(tx)).toEqual([
          [2000, day(0), day(3)],
          [1500, day(3), after(day(4), 1)],
          [2000, after(day(4), 1), null],
        ]);
      }));

    it('keeps a sale that ran between two sweeps when the seller then removes it', () =>
      inTx(async (tx) => {
        await start(tx);
        await change(tx, day(1), { salePriceMinor: 1500n, saleStartsAt: day(3) });
        await change(tx, day(5), { salePriceMinor: null, saleStartsAt: null });
        expect((await rows(tx)).map((r) => r[0])).toEqual([2000, 1500, 2000]);
      }));

    it('does not invent a sale whose dates were already over when it was entered', () =>
      inTx(async (tx) => {
        await start(tx);
        await change(tx, day(8), {
          salePriceMinor: 100n,
          saleStartsAt: day(2),
          saleEndsAt: day(3),
        });
        await catchUpOfferPrice(tx, offerId, day(9));
        expect(await rows(tx)).toEqual([[2000, day(0), null]]);
      }));

    it('gives the lowest price of the last 30 days in the current currency', () =>
      inTx(async (tx) => {
        await start(tx);
        await change(tx, day(1), { priceMinor: 900n });
        await change(tx, day(2), { priceMinor: 1900n });
        expect(await lowestRecentPriceMinor(tx, offerId, day(31))).toBe(900n);
        expect(await lowestRecentPriceMinor(tx, offerId, day(32))).toBe(1900n);
        await change(tx, day(33), { priceMinor: 5000n, currency: 'EUR' });
        expect(await lowestRecentPriceMinor(tx, offerId, day(34))).toBe(5000n);
      }));

    describe('"Lowest price in 30 days" on the product page (plan/54 SR-T15)', () => {
      const isLowest = async (
        tx: Prisma.TransactionClient,
        at: Date,
        priceMinor: bigint,
        currency = 'USD',
      ) =>
        (await offersAtLowestRecentPrice(tx, [{ offerId, priceMinor, currency }], at)).size === 1;

      it('shows after a real drop, and not at a higher price or in another currency', () =>
        inTx(async (tx) => {
          await start(tx);
          await change(tx, day(35), { priceMinor: 1500n });
          expect(await isLowest(tx, day(36), 1500n)).toBe(true);
          expect(await isLowest(tx, day(36), 1600n)).toBe(false);
          expect(await isLowest(tx, day(36), 1500n, 'EUR')).toBe(false);
          // After 30 days at this price nothing was more expensive any more.
          expect(await isLowest(tx, day(66), 1500n)).toBe(false);
        }));

      it('does not show when the price never changed, or was lower in those days', () =>
        inTx(async (tx) => {
          await start(tx);
          expect(await isLowest(tx, day(40), 2000n)).toBe(false);
          await change(tx, day(41), { priceMinor: 900n });
          await change(tx, day(42), { priceMinor: 1500n });
          expect(await isLowest(tx, day(43), 1500n)).toBe(false);
        }));

      it('needs 30 full days of history', () =>
        inTx(async (tx) => {
          await start(tx);
          await change(tx, day(5), { priceMinor: 1500n });
          expect(await isLowest(tx, day(10), 1500n)).toBe(false);
          expect(await isLowest(tx, day(30), 1500n)).toBe(true);
        }));
    });
  });

  describe('campaign rules in the database', () => {
    let base: Prisma.PlatformCampaignUncheckedCreateInput;
    beforeEach(() => {
      base = {
        slug: `cm0-${randomUUID()}`,
        type: 'event',
        name: { en: 'CM0' },
        startsAt: day(10),
        endsAt: day(12),
        applicationsCloseAt: day(7),
        minDiscountBps: 1000,
        createdBy: staffId,
      };
    });
    const entry = (
      campaign: { id: string; startsAt: Date; endsAt: Date },
      patch: Partial<Prisma.CampaignEntryUncheckedCreateInput> = {},
    ): Prisma.CampaignEntryUncheckedCreateInput => ({
      campaignId: campaign.id,
      startsAt: campaign.startsAt,
      endsAt: campaign.endsAt,
      offerId,
      sellerId,
      campaignPriceMinor: 1500n,
      referencePriceMinor: 1900n,
      origin: 'applied',
      status: 'pending',
      ...patch,
    });

    it.each([
      ['end before start', { endsAt: day(9) }, 'dates_chk'],
      ['applications closing after the start', { applicationsCloseAt: day(11) }, 'dates_chk'],
      ['flash sale over 24 hours', { type: 'flash' as const }, 'flash_length_chk'],
      ['no discount', { minDiscountBps: 0 }, 'min_discount_chk'],
      ['platform part without a budget', { platformShareBps: 3000 }, 'budget_chk'],
    ])('refuses a campaign with %s', async (_name, patch, constraint) => {
      await expect(
        inTx(async (tx) => {
          await tx.platformCampaign.create({ data: { ...base, ...patch } });
        }),
      ).rejects.toThrow(constraint);
    });

    it('keeps an offer in one campaign at a time, and allows back-to-back dates', async () => {
      const second = { ...base, slug: `${base.slug}-b`, applicationsCloseAt: day(5) };
      await inTx(async (tx) => {
        const a = await tx.platformCampaign.create({ data: base });
        const b = await tx.platformCampaign.create({
          data: { ...second, startsAt: day(12), endsAt: day(13) },
        });
        await tx.campaignEntry.create({ data: entry(a) });
        await tx.campaignEntry.create({ data: entry(b) });
      });
      await expect(
        inTx(async (tx) => {
          const a = await tx.platformCampaign.create({ data: base });
          const b = await tx.platformCampaign.create({
            data: { ...second, startsAt: day(11), endsAt: day(13) },
          });
          await tx.campaignEntry.create({ data: entry(a) });
          // An unanswered invitation does not take the offer; a second application does.
          await tx.campaignEntry.create({
            data: entry(b, { origin: 'invited', status: 'invited' }),
          });
          await tx.campaignEntry.updateMany({
            where: { campaignId: b.id },
            data: { status: 'approved' },
          });
        }),
      ).rejects.toThrow('one_at_a_time_excl');
    });

    it('moves the entry dates with the campaign', () =>
      inTx(async (tx) => {
        const a = await tx.platformCampaign.create({ data: base });
        const e = await tx.campaignEntry.create({ data: entry(a) });
        await tx.platformCampaign.update({ where: { id: a.id }, data: { endsAt: day(14) } });
        const moved = await tx.campaignEntry.findUniqueOrThrow({ where: { id: e.id } });
        expect(moved.endsAt).toEqual(day(14));
      }));

    it.each([
      ['more units sold and held than the deal quantity', { dealQty: 5, soldQty: 3, heldQty: 3 }],
      ['a price that is no discount', { campaignPriceMinor: 1900n }],
      ['a rejection without a reason', { status: 'rejected' as const }],
    ])('refuses an entry with %s', async (_name, patch) => {
      await expect(
        inTx(async (tx) => {
          const a = await tx.platformCampaign.create({ data: base });
          await tx.campaignEntry.create({ data: entry(a, patch) });
        }),
      ).rejects.toThrow('_chk');
    });

    const products = Array.from({ length: 5 }, () => randomUUID());
    it.each([
      ['a path in the site', { targetKind: 'url', targetUrl: '/c/shoes' }, true],
      ['another host', { targetKind: 'url', targetUrl: 'https://evil.test' }, false],
      ['a hidden other host', { targetKind: 'url', targetUrl: '//evil.test' }, false],
      ['a hidden other host with a backslash', { targetKind: 'url', targetUrl: '/\\evil' }, false],
      ['no target', { targetKind: 'url' }, false],
      [
        'five featured products',
        {
          slot: 'search_featured',
          targetKind: 'products',
          targetProductIds: products,
          keywords: ['tee'],
        },
        false,
      ],
    ] as const)('slot item with %s', async (_name, patch, allowed) => {
      const run = inTx(async (tx) => {
        const { targetProductIds, keywords, ...rest } = {
          targetProductIds: [],
          keywords: [],
          ...patch,
        };
        await tx.slotItem.create({
          data: {
            slot: 'home_hero',
            startsAt: day(1),
            createdBy: staffId,
            targetProductIds: [...targetProductIds],
            keywords: [...keywords],
            ...rest,
          },
        });
      });
      if (allowed) await run;
      else await expect(run).rejects.toThrow('slot_item_');
    });
  });
});
