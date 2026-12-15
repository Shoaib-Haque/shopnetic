import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthorizationError, Permission, Role, type Actor } from '@shopnetic/auth';
import {
  campaignCreateBodySchema,
  campaignUpdateBodySchema,
  type AdminCampaign,
  type CampaignEntriesBody,
} from '@shopnetic/contracts';
import { PrismaClient, recordOfferPrice } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { CampaignsService } from './campaigns.service.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe.skipIf(!hasDb)('Campaigns CM1 (integration)', () => {
  const prisma = new PrismaClient();
  const campaigns = new CampaignsService(prisma as never, new AuditService(prisma as never));
  const entries = new CampaignEntriesService(
    prisma as never,
    new AuditService(prisma as never),
    campaigns,
  );
  const accountIds: string[] = [];
  const sellers: { id: string; actor: Actor; offers: string[] }[] = [];
  const categoryIds: string[] = [];
  // Prisma reads `undefined` in a filter as "no filter", so a failed setup must not reach a cleanup
  // that deletes by id: the ids start as values that match nothing.
  let productId: string = randomUUID();
  let staff: Actor = { accountId: randomUUID(), plane: 'staff', grants: [] };

  const account = async (plane: 'staff' | 'marketplace'): Promise<string> => {
    const { id } = await prisma.account.create({
      data: { email: `cm1-${randomUUID()}@test.local`, plane },
    });
    accountIds.push(id);
    return id;
  };

  beforeAll(async () => {
    staff = { accountId: await account('staff'), plane: 'staff', grants: [] };
    const category = async (parentId: string | null): Promise<string> => {
      const { id } = await prisma.category.create({
        data: { slug: `cm1-${randomUUID()}`, nameI18n: { en: `CM1 ${randomUUID()}` }, parentId },
      });
      categoryIds.push(id);
      return id;
    };
    const parent = await category(null);
    const child = await category(parent);
    await category(null); // unrelated
    await prisma.$executeRaw`UPDATE "catalog"."category" SET "path" = 'cm1a'::ltree WHERE "id" = ${parent}::uuid AND "path" IS NULL`;
    await prisma.$executeRaw`
      UPDATE "catalog"."category" c SET "path" = p."path" || 'cm1b'::ltree
      FROM "catalog"."category" p WHERE c."id" = ${child}::uuid AND p."id" = ${parent}::uuid AND c."path" IS NULL`;
    const product = await prisma.product.create({
      data: {
        slug: `cm1-${randomUUID()}`,
        titleI18n: { en: 'Campaign Kettle' },
        categoryId: child,
        status: 'active',
      },
    });
    productId = product.id;
    const variants = await Promise.all(
      ['a', 'b'].map((c) =>
        prisma.variant.create({
          data: { productId, comboSignature: c, skuCode: `CM1-${randomUUID()}` },
        }),
      ),
    );
    for (let i = 0; i < 2; i++) {
      const accountId = await account('marketplace');
      const seller = await prisma.seller.create({
        data: { accountId, legalName: `CM1 Seller ${i}`, country: 'US', status: 'approved' },
      });
      const offers: string[] = [];
      for (const v of variants) {
        const offer = await prisma.offer.create({
          data: { sellerId: seller.id, variantId: v.id, priceMinor: 2000n, currency: 'USD' },
        });
        offers.push(offer.id);
      }
      sellers.push({
        id: seller.id,
        offers,
        actor: {
          accountId,
          plane: 'marketplace',
          grants: [
            {
              role: Role.SELLER,
              scopeType: 'seller',
              scopeId: seller.id,
              permissions: [Permission.SELLER_CAMPAIGNS_JOIN],
            },
          ],
        },
      });
    }
  });

  const clean = async (): Promise<void> => {
    await prisma.sellerOutbox.deleteMany({ where: { eventType: 'campaign.seller_notice' } });
    await prisma.campaignEntry.deleteMany({
      where: { sellerId: { in: sellers.map((s) => s.id) } },
    });
    await prisma.platformCampaign.deleteMany({ where: { createdBy: staff.accountId } });
    const offerId = { in: sellers.flatMap((s) => s.offers) };
    await prisma.offerPriceHistory.deleteMany({ where: { offerId } });
  };
  beforeEach(async () => {
    await clean();
    for (const s of sellers) {
      for (const id of s.offers) {
        await prisma.offer.update({ where: { id }, data: { priceMinor: 2000n } });
        await prisma.$transaction((tx) =>
          recordOfferPrice(tx, id, new Date(Date.now() - 40 * DAY)),
        );
      }
    }
  });
  afterAll(async () => {
    await clean();
    const sellerId = { in: sellers.map((s) => s.id) };
    await prisma.offer.deleteMany({ where: { sellerId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    await prisma.variant.deleteMany({ where: { productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    for (const id of [...categoryIds].reverse()) await prisma.category.delete({ where: { id } });
    // Audit rows stay (append-only), so the staff account does too.
    await prisma.account.deleteMany({ where: { id: { in: accountIds.slice(1) } } });
    await prisma.$disconnect();
  });

  const body = (over: Record<string, unknown> = {}) => {
    const start = Date.now() + 10 * DAY;
    return campaignCreateBodySchema.parse({
      type: 'event',
      slug: `cm1-${randomUUID()}`,
      name: { en: 'Winter sale' },
      description: null,
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(start + 3 * DAY).toISOString(),
      minDiscountBps: 1000,
      platformShareBps: 0,
      budgetMinor: null,
      allowSellerContinue: true,
      ...over,
    });
  };
  const openCampaign = async (over: Record<string, unknown> = {}): Promise<AdminCampaign> => {
    const c = await campaigns.create(staff, body(over));
    return campaigns.open(staff, c.id, { expectedUpdatedAt: c.updatedAt });
  };
  const line = (offerId: string, over: Partial<CampaignEntriesBody['entries'][number]> = {}) => ({
    offerId,
    campaignPriceMinor: 1800,
    dealQty: null,
    perBuyerLimit: null,
    sellerContinue: false,
    ...over,
  });
  const at = (s: number, o = 0): string => sellers[s]?.offers[o] ?? '';
  const actor = (s: number): Actor => sellers[s]?.actor ?? staff;
  const entryOf = async (campaignId: string, offerId: string) =>
    prisma.campaignEntry.findUniqueOrThrow({
      where: { campaignId_offerId: { campaignId, offerId } },
    });
  const version = (e: { updatedAt: Date }) => ({ expectedUpdatedAt: e.updatedAt.toISOString() });
  const rulesOf = async (p: Promise<unknown>): Promise<string[]> => {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    return err instanceof AppError ? (err.fields ?? []).map((f) => `${f.field}:${f.rule}`) : [];
  };
  const notices = async () =>
    (
      await prisma.sellerOutbox.findMany({
        where: { eventType: 'campaign.seller_notice' },
        orderBy: { id: 'asc' },
      })
    ).map((r) => r.payload);

  describe('admin campaigns', () => {
    it('closes applications 3 days before the start unless told otherwise', async () => {
      const b = body();
      const c = await campaigns.create(staff, b);
      expect(c.status).toBe('draft');
      expect(Date.parse(c.startsAt) - Date.parse(c.applicationsCloseAt)).toBe(3 * DAY);
    });

    it('refuses a used link and an unknown category', async () => {
      const b = body();
      await campaigns.create(staff, b);
      await expect(campaigns.create(staff, b)).rejects.toMatchObject({
        code: 'CAMPAIGN_SLUG_TAKEN',
      });
      expect(await rulesOf(campaigns.create(staff, body({ categoryIds: [randomUUID()] })))).toEqual(
        ['categoryIds:not_found'],
      );
    });

    it('refuses to open when the closing time has passed, and a stale edit', async () => {
      const soon = Date.now() + DAY;
      const late = await campaigns.create(
        staff,
        body({
          startsAt: new Date(soon).toISOString(),
          endsAt: new Date(soon + DAY).toISOString(),
        }),
      );
      expect(
        await rulesOf(campaigns.open(staff, late.id, { expectedUpdatedAt: late.updatedAt })),
      ).toEqual(['applicationsCloseAt:in_past']);
      const stale = campaignUpdateBodySchema.parse({
        ...body(),
        expectedUpdatedAt: new Date(0).toISOString(),
      });
      await expect(campaigns.update(staff, late.id, stale)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('locks the terms once a seller took part; texts still change', async () => {
      const c = await openCampaign();
      const edit = (over: Record<string, unknown>, updatedAt: string) =>
        campaigns.update(
          staff,
          c.id,
          campaignUpdateBodySchema.parse({ ...c, ...over, expectedUpdatedAt: updatedAt }),
        );
      const lower = await edit({ minDiscountBps: 500 }, c.updatedAt);
      expect(lower.minDiscountBps).toBe(500);
      await entries.apply(actor(0), c.id, { entries: [line(at(0))] });
      await expect(edit({ minDiscountBps: 2000 }, lower.updatedAt)).rejects.toMatchObject({
        code: 'CAMPAIGN_TERMS_LOCKED',
      });
      const renamed = await edit(
        { minDiscountBps: 500, name: { en: 'New name' } },
        lower.updatedAt,
      );
      expect(renamed).toMatchObject({ name: { en: 'New name' }, termsLocked: true });
    });

    it('finds campaigns by name in any case and keeps the status filter', async () => {
      const name = `Zebra ${randomUUID()}`;
      const c = await openCampaign({ name: { en: name } });
      const q = name.toUpperCase();
      const ids = async (status: 'open' | 'draft') =>
        (await campaigns.list({ q, status, limit: 20 })).data.map((r) => r.id);
      expect(await ids('open')).toEqual([c.id]);
      expect(await ids('draft')).toEqual([]);
    });
  });

  describe('applying', () => {
    it('accepts the highest allowed price and refuses one cent more', async () => {
      const c = await openCampaign();
      expect(
        await rulesOf(
          entries.apply(actor(0), c.id, {
            entries: [line(at(0)), line(at(0, 1), { campaignPriceMinor: 1801 })],
          }),
        ),
      ).toEqual(['entries.1.campaignPriceMinor:price_too_high']);
      // All or nothing: the good line was not saved either.
      expect(await prisma.campaignEntry.count({ where: { campaignId: c.id } })).toBe(0);
      await entries.apply(actor(0), c.id, { entries: [line(at(0))] });
      expect(await entryOf(c.id, at(0))).toMatchObject({
        status: 'pending',
        referencePriceMinor: 2000n,
        campaignPriceMinor: 1800n,
      });
    });

    it('a raised price does not raise the reference price', async () => {
      const c = await openCampaign();
      await prisma.$transaction(async (tx) => {
        await tx.offer.update({ where: { id: at(0) }, data: { priceMinor: 4000n } });
        await recordOfferPrice(tx, at(0), new Date(Date.now() - DAY));
      });
      expect(
        await rulesOf(
          entries.apply(actor(0), c.id, { entries: [line(at(0), { campaignPriceMinor: 3000 })] }),
        ),
      ).toEqual(['entries.0.campaignPriceMinor:price_too_high']);
      const { data } = await entries.offersForSeller(actor(0), c.id, { offset: 0, limit: 20 });
      expect(data.find((o) => o.offerId === at(0))).toMatchObject({
        currentPriceMinor: 4000,
        referencePriceMinor: 2000,
        maxCampaignPriceMinor: 1800,
      });
    });

    it("refuses another shop's offer, one out of scope and an overlapping campaign", async () => {
      const c = await openCampaign({ categoryIds: [categoryIds[0]] });
      expect(await rulesOf(entries.apply(actor(0), c.id, { entries: [line(at(1))] }))).toEqual([
        'entries.0.offerId:offer_not_available',
      ]);
      // The product is in a child of the chosen category: allowed.
      await entries.apply(actor(0), c.id, { entries: [line(at(0))] });
      const other = await openCampaign({ categoryIds: [categoryIds[2]] });
      expect(await rulesOf(entries.apply(actor(0), other.id, { entries: [line(at(0))] }))).toEqual([
        'entries.0.offerId:out_of_scope',
      ]);
      const all = await openCampaign();
      expect(await rulesOf(entries.apply(actor(0), all.id, { entries: [line(at(0))] }))).toEqual([
        'entries.0.offerId:other_campaign',
      ]);
    });

    it('a flash sale needs a deal quantity', async () => {
      const start = Date.now() + 10 * DAY;
      const c = await openCampaign({
        type: 'flash',
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 2 * HOUR).toISOString(),
      });
      expect(await rulesOf(entries.apply(actor(0), c.id, { entries: [line(at(0))] }))).toEqual([
        'entries.0.dealQty:deal_qty_required',
      ]);
      await entries.apply(actor(0), c.id, { entries: [line(at(0), { dealQty: 5 })] });
    });

    it('a draft is hidden, a closed one refuses, an approved entry cannot be changed', async () => {
      const draft = await campaigns.create(staff, body());
      await expect(
        entries.apply(actor(0), draft.id, { entries: [line(at(0))] }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const c = await openCampaign();
      await expect(
        entries.apply(
          actor(0),
          c.id,
          { entries: [line(at(0))] },
          new Date(Date.parse(c.applicationsCloseAt) + 1),
        ),
      ).rejects.toMatchObject({ code: 'CAMPAIGN_CLOSED' });
      await entries.apply(actor(0), c.id, { entries: [line(at(0))] });
      const e = await entryOf(c.id, at(0));
      await entries.decide(staff, c.id, {
        decision: 'approve',
        entries: [{ id: e.id, ...version(e) }],
      });
      expect(
        await rulesOf(
          entries.apply(actor(0), c.id, { entries: [line(at(0), { campaignPriceMinor: 1000 })] }),
        ),
      ).toEqual(['entries.0.offerId:already_in_campaign']);
    });

    it('two applications for overlapping campaigns at once: one wins', async () => {
      const [a, b] = [await openCampaign(), await openCampaign()];
      const done = await Promise.allSettled(
        [a, b].map((c) => entries.apply(actor(0), c.id, { entries: [line(at(0))] })),
      );
      expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1);
      const lost = done.find((d) => d.status === 'rejected');
      expect(lost?.reason).toBeInstanceOf(AppError);
    });
  });

  describe('decisions, invitations, withdrawal', () => {
    it('approves in bulk, skips what changed or got too expensive, tells each shop once', async () => {
      const c = await openCampaign();
      await entries.apply(actor(0), c.id, { entries: [line(at(0)), line(at(0, 1))] });
      await entries.apply(actor(1), c.id, { entries: [line(at(1)), line(at(1, 1))] });
      const rows = await Promise.all(
        [at(0), at(0, 1), at(1), at(1, 1)].map((o) => entryOf(c.id, o)),
      );
      const [first, second, third, fourth] = rows;
      if (!first || !second || !third || !fourth) throw new Error('missing entries');
      // Offer 3 was cut to $15 meanwhile: the 30-day low fell, so $18 is no longer a discount.
      await prisma.$transaction(async (tx) => {
        await tx.offer.update({ where: { id: at(1) }, data: { priceMinor: 1500n } });
        await recordOfferPrice(tx, at(1), new Date());
      });
      const result = await entries.decide(staff, c.id, {
        decision: 'approve',
        entries: [
          ...[first, second, third].map((e) => ({ id: e.id, ...version(e) })),
          { id: fourth.id, expectedUpdatedAt: new Date(0).toISOString() },
        ],
      });
      expect(new Set(result.decidedIds)).toEqual(new Set([first.id, second.id]));
      expect(result.skipped).toEqual(
        expect.arrayContaining([
          { id: third.id, reason: 'price_too_high' },
          { id: fourth.id, reason: 'changed' },
        ]),
      );
      expect(await notices()).toEqual([
        {
          accountId: actor(0).accountId,
          campaignId: c.id,
          campaignName: 'Winter sale',
          change: 'approved',
          count: 2,
        },
      ]);
    });

    it('a rejected seller gets the reason and can apply again', async () => {
      const c = await openCampaign();
      await entries.apply(actor(0), c.id, { entries: [line(at(0))] });
      const e = await entryOf(c.id, at(0));
      await entries.decide(staff, c.id, {
        decision: 'reject',
        reason: 'Photo missing',
        entries: [{ id: e.id, ...version(e) }],
      });
      expect(await entryOf(c.id, at(0))).toMatchObject({
        status: 'rejected',
        rejectReason: 'Photo missing',
      });
      expect((await notices())[0]).toMatchObject({ change: 'rejected', reason: 'Photo missing' });
      await entries.apply(actor(0), c.id, { entries: [line(at(0), { campaignPriceMinor: 1700 })] });
      expect(await entryOf(c.id, at(0))).toMatchObject({ status: 'pending', rejectReason: null });
    });

    it('an accepted invitation is approved; only the invited shop can accept', async () => {
      const c = await openCampaign();
      await entries.invite(staff, c.id, { entries: [line(at(0)), line(at(1))] });
      expect(await notices()).toHaveLength(2);
      const e = await entryOf(c.id, at(0));
      const accept = { ...version(e), sellerContinue: true };
      await expect(entries.accept(actor(1), e.id, accept)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await entries.accept(actor(0), e.id, accept);
      expect(await entryOf(c.id, at(0))).toMatchObject({
        status: 'approved',
        sellerContinue: true,
      });
      await expect(entries.accept(actor(0), e.id, accept)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('the seller withdraws before the start only; admin removes while live', async () => {
      const c = await openCampaign();
      await entries.invite(staff, c.id, { entries: [line(at(0)), line(at(0, 1))] });
      for (const o of [at(0), at(0, 1)]) {
        const e = await entryOf(c.id, o);
        await entries.accept(actor(0), e.id, { ...version(e), sellerContinue: false });
      }
      const first = await entryOf(c.id, at(0));
      await entries.withdraw(actor(0), first.id, version(first));
      expect((await entryOf(c.id, at(0))).status).toBe('withdrawn');

      const second = await entryOf(c.id, at(0, 1));
      await prisma.platformCampaign.update({ where: { id: c.id }, data: { status: 'live' } });
      await expect(entries.withdraw(actor(0), second.id, version(second))).rejects.toMatchObject({
        code: 'CAMPAIGN_CLOSED',
      });
      await entries.remove(staff, second.id, { reason: 'Wrong item' });
      expect((await entryOf(c.id, at(0, 1))).status).toBe('removed');
    });

    it('cancelling ends every entry, frees the offers and writes the audit log', async () => {
      const c = await openCampaign();
      await entries.apply(actor(0), c.id, { entries: [line(at(0))] });
      await campaigns.cancel(staff, c.id, { reason: 'No longer planned' });
      expect((await entryOf(c.id, at(0))).status).toBe('removed');
      const again = await openCampaign();
      await entries.apply(actor(0), again.id, { entries: [line(at(0))] });
      const log = await prisma.auditEvent.findFirst({
        where: { targetId: c.id, action: 'campaign.cancelled' },
      });
      expect(log).toMatchObject({ reason: 'No longer planned', actorAccountId: staff.accountId });
    });
  });

  it('a shop without seller:campaigns:join is refused', async () => {
    const without: Actor = { ...actor(0), grants: [] };
    await expect(entries.listForSeller(without, { tab: 'open', limit: 20 })).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });

  it('sellers see open campaigns and their own, never drafts or budgets', async () => {
    const draft = await campaigns.create(staff, body());
    const c = await openCampaign({ platformShareBps: 5000, budgetMinor: 50_000 });
    await entries.apply(actor(0), c.id, { entries: [line(at(0))] });
    const open = await entries.listForSeller(actor(0), { tab: 'open', limit: 50 });
    const row = open.data.find((r) => r.id === c.id);
    expect(row).toMatchObject({ platformShareBps: 5000, counts: { pending: 1 } });
    expect(row).not.toHaveProperty('budgetMinor');
    expect(open.data.map((r) => r.id)).not.toContain(draft.id);
    const mine = async (s: number) =>
      (await entries.listForSeller(actor(s), { tab: 'mine', limit: 50 })).data.map((r) => r.id);
    expect(await mine(0)).toEqual([c.id]);
    expect(await mine(1)).toEqual([]);
    const page = { limit: 20 };
    expect((await entries.entriesForSeller(actor(1), c.id, page)).data).toEqual([]);
    const search = await entries.entriesForAdmin(c.id, { ...page, q: 'kettle' });
    expect(search.data).toMatchObject([{ productTitle: 'Campaign Kettle', status: 'pending' }]);
    expect((await entries.entriesForAdmin(c.id, { ...page, q: 'nothing' })).data).toEqual([]);
  });
});
