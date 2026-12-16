import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, Role, ROLE_PERMISSIONS, type Actor } from '@shopnetic/auth';
import { AdminCampaignsController, SellerCampaignsController } from './campaigns.controller.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { CampaignRemindersController } from './campaign-reminders.controller.js';
import { CampaignRemindersService } from './campaign-reminders.service.js';
import { CampaignResultsService } from './campaign-results.service.js';
import { CampaignsService } from './campaigns.service.js';
import { STAFF_AUDIENCE, STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { StorageService } from '../storage/storage.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';

const buyerId = randomUUID();
const sellerId = randomUUID();
const otherSellerId = randomUUID();

const buyerActor: Actor = {
  accountId: buyerId,
  plane: 'marketplace',
  grants: [
    {
      role: Role.BUYER,
      scopeType: 'global',
      scopeId: null,
      permissions: ROLE_PERMISSIONS.BUYER,
    },
  ],
};

const sellerWithGrant: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    {
      role: Role.SELLER,
      scopeType: 'seller',
      scopeId: sellerId,
      permissions: [Permission.SELLER_CAMPAIGNS_JOIN],
    },
  ],
};

const sellerWrongShopGrant: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    {
      role: Role.SELLER,
      scopeType: 'seller',
      scopeId: otherSellerId,
      permissions: [Permission.SELLER_CAMPAIGNS_JOIN],
    },
  ],
};

const adminWithPerm: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    {
      role: Role.ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: [Permission.CAMPAIGN_MANAGE],
    },
  ],
};

const staffWithoutPerm: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    {
      role: Role.SERVICE_ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: ROLE_PERMISSIONS.SERVICE_ADMIN,
    },
  ],
};

describe('CM3b HTTP: Reminders & Results (CM-T35, CM-T40)', () => {
  let app: HttpApp;
  const reminders = new Map<string, { campaignId: string; accountId: string }>();

  const campaignIdScheduled = randomUUID();
  const campaignIdLive = randomUUID();
  const campaignIdEnded = randomUUID();
  const campaignIdOpen = randomUUID();
  const campaignIdDraft = randomUUID();
  const campaignIdCancelled = randomUUID();

  const now = Date.now();
  const campaignsBySlug = new Map<
    string,
    {
      id: string;
      slug: string;
      status: 'draft' | 'open' | 'scheduled' | 'live' | 'ended' | 'cancelled';
      startsAt: Date;
      endsAt: Date;
      applicationsCloseAt: Date;
      budgetMinor: bigint | null;
      spentMinor: bigint;
    }
  >([
    [
      'upcoming-sale',
      {
        id: campaignIdScheduled,
        slug: 'upcoming-sale',
        status: 'scheduled',
        applicationsCloseAt: new Date(now - 3600_000),
        startsAt: new Date(now + 3600_000),
        endsAt: new Date(now + 86400_000),
        budgetMinor: 50000n,
        spentMinor: 0n,
      },
    ],
    [
      'live-sale',
      {
        id: campaignIdLive,
        slug: 'live-sale',
        status: 'live',
        applicationsCloseAt: new Date(now - 7200_000),
        startsAt: new Date(now - 3600_000),
        endsAt: new Date(now + 86400_000),
        budgetMinor: 50000n,
        spentMinor: 1000n,
      },
    ],
    [
      'ended-sale',
      {
        id: campaignIdEnded,
        slug: 'ended-sale',
        status: 'ended',
        applicationsCloseAt: new Date(now - 86400_000 * 3),
        startsAt: new Date(now - 86400_000 * 2),
        endsAt: new Date(now - 3600_000),
        budgetMinor: 50000n,
        spentMinor: 1000n,
      },
    ],
    [
      'open-sale',
      {
        id: campaignIdOpen,
        slug: 'open-sale',
        status: 'open',
        applicationsCloseAt: new Date(now + 3600_000),
        startsAt: new Date(now + 7200_000),
        endsAt: new Date(now + 86400_000),
        budgetMinor: null,
        spentMinor: 0n,
      },
    ],
    [
      'draft-sale',
      {
        id: campaignIdDraft,
        slug: 'draft-sale',
        status: 'draft',
        applicationsCloseAt: new Date(now + 3600_000),
        startsAt: new Date(now + 7200_000),
        endsAt: new Date(now + 86400_000),
        budgetMinor: null,
        spentMinor: 0n,
      },
    ],
    [
      'cancelled-sale',
      {
        id: campaignIdCancelled,
        slug: 'cancelled-sale',
        status: 'cancelled',
        applicationsCloseAt: new Date(now + 3600_000),
        startsAt: new Date(now + 7200_000),
        endsAt: new Date(now + 86400_000),
        budgetMinor: null,
        spentMinor: 0n,
      },
    ],
  ]);

  const campaignsById = new Map([...campaignsBySlug.values()].map((c) => [c.id, c]));

  beforeAll(async () => {
    const mockPrisma = {
      platformCampaign: {
        findUnique: vi.fn(async ({ where }: { where: { slug?: string; id?: string } }) => {
          if (where.slug) return campaignsBySlug.get(where.slug) ?? null;
          if (where.id) return campaignsById.get(where.id) ?? null;
          return null;
        }),
      },
      campaignReminder: {
        count: vi.fn(async ({ where }: { where: { campaignId: string; accountId: string } }) => {
          const k = `${where.campaignId}:${where.accountId}`;
          return reminders.has(k) ? 1 : 0;
        }),
        upsert: vi.fn(
          async ({
            where,
            create,
          }: {
            where: { campaignId_accountId: { campaignId: string; accountId: string } };
            create: { campaignId: string; accountId: string };
          }) => {
            const k = `${where.campaignId_accountId.campaignId}:${where.campaignId_accountId.accountId}`;
            reminders.set(k, create);
            return create;
          },
        ),
        deleteMany: vi.fn(
          async ({ where }: { where: { campaignId: string; accountId: string } }) => {
            const k = `${where.campaignId}:${where.accountId}`;
            const existed = reminders.delete(k);
            return { count: existed ? 1 : 0 };
          },
        ),
      },
      seller: {
        findUnique: vi.fn(async () => ({ id: sellerId, status: 'approved', deletedAt: null })),
      },
      campaignEntry: {
        count: vi.fn(async () => 1),
      },
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.join(' ');
        if (sql.includes('totalCount')) {
          return [
            {
              totalCount: 0n,
              orders: 0n,
              units: 0n,
              salesMinor: 0n,
              discountMinor: 0n,
              platformPaidMinor: 0n,
              cancelledUnits: 0n,
            },
          ];
        }
        return [];
      }),
    };

    const remindersSvc = new CampaignRemindersService(mockPrisma as never);
    const resultsSvc = new CampaignResultsService(mockPrisma as never);

    app = await startHttpApp([
      {
        controller: CampaignRemindersController,
        deps: [{ token: CampaignRemindersService, value: remindersSvc }],
      },
      {
        controller: AdminCampaignsController,
        deps: [
          { token: CampaignsService, value: {} },
          { token: CampaignEntriesService, value: {} },
          { token: CampaignResultsService, value: resultsSvc },
          { token: StorageService, value: {} },
        ],
      },
      {
        controller: SellerCampaignsController,
        deps: [
          { token: CampaignEntriesService, value: {} },
          { token: CampaignResultsService, value: resultsSvc },
        ],
      },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rejects guests with 401 and handles buyer set/remove idempotently for scheduled campaigns', async () => {
    const u1 = await app.request('GET', '/promotions/v1/me/campaign-reminders/upcoming-sale');
    expect(u1.status).toBe(401);
    const u2 = await app.request('PUT', '/promotions/v1/me/campaign-reminders/upcoming-sale');
    expect(u2.status).toBe(401);

    const g1 = await app.request('GET', '/promotions/v1/me/campaign-reminders/upcoming-sale', {
      actor: buyerActor,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(g1.status).toBe(200);
    expect((g1.body as { data: { reminded: boolean } }).data).toEqual({ reminded: false });

    const p1 = await app.request('PUT', '/promotions/v1/me/campaign-reminders/upcoming-sale', {
      actor: buyerActor,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(p1.status).toBe(200);
    expect((p1.body as { data: { reminded: boolean } }).data).toEqual({ reminded: true });

    const p2 = await app.request('PUT', '/promotions/v1/me/campaign-reminders/upcoming-sale', {
      actor: buyerActor,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(p2.status).toBe(200);
    expect(reminders.size).toBe(1);

    const d1 = await app.request('DELETE', '/promotions/v1/me/campaign-reminders/upcoming-sale', {
      actor: buyerActor,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(d1.status).toBe(200);
    expect((d1.body as { data: { reminded: boolean } }).data).toEqual({ reminded: false });

    const d2 = await app.request('DELETE', '/promotions/v1/me/campaign-reminders/upcoming-sale', {
      actor: buyerActor,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(d2.status).toBe(200);
  });

  it('returns 409 for live/ended and 404 for draft/open/cancelled/unknown slugs', async () => {
    for (const slug of ['live-sale', 'ended-sale']) {
      const r1 = await app.request('PUT', `/promotions/v1/me/campaign-reminders/${slug}`, {
        actor: buyerActor,
        audience: STOREFRONT_AUDIENCE,
      });
      expect(r1.status).toBe(409);
      expect((r1.body as { error: { code: string } }).error.code).toBe('CAMPAIGN_REMINDER_CLOSED');

      const r2 = await app.request('DELETE', `/promotions/v1/me/campaign-reminders/${slug}`, {
        actor: buyerActor,
        audience: STOREFRONT_AUDIENCE,
      });
      expect(r2.status).toBe(200);
    }

    for (const slug of ['draft-sale', 'open-sale', 'cancelled-sale', 'does-not-exist']) {
      const g = await app.request('GET', `/promotions/v1/me/campaign-reminders/${slug}`, {
        actor: buyerActor,
        audience: STOREFRONT_AUDIENCE,
      });
      expect(g.status).toBe(404);
      const p = await app.request('PUT', `/promotions/v1/me/campaign-reminders/${slug}`, {
        actor: buyerActor,
        audience: STOREFRONT_AUDIENCE,
      });
      expect(p.status).toBe(404);
    }
  });

  it('enforces admin Permission.CAMPAIGN_MANAGE, seller shop-scoped grant, 409 before start, and CSV headers', async () => {
    const noPerm = await app.request('GET', `/admin/v1/campaigns/${campaignIdLive}/results`, {
      actor: staffWithoutPerm,
      audience: STAFF_AUDIENCE,
    });
    expect(noPerm.status).toBe(403);

    const notReadyAdmin = await app.request(
      'GET',
      `/admin/v1/campaigns/${campaignIdOpen}/results`,
      { actor: adminWithPerm, audience: STAFF_AUDIENCE },
    );
    expect(notReadyAdmin.status).toBe(409);
    expect((notReadyAdmin.body as { error: { code: string } }).error.code).toBe(
      'CAMPAIGN_RESULTS_NOT_READY',
    );

    const okAdmin = await app.request(
      'GET',
      `/admin/v1/campaigns/${campaignIdLive}/results?view=sellers`,
      { actor: adminWithPerm, audience: STAFF_AUDIENCE },
    );
    expect(okAdmin.status).toBe(200);

    const adminCsv = await app.request(
      'GET',
      `/admin/v1/campaigns/${campaignIdLive}/results/export?view=entries`,
      { actor: adminWithPerm, audience: STAFF_AUDIENCE },
    );
    expect(adminCsv.status).toBe(200);
    expect(adminCsv.headers.get('content-type')).toContain('text/csv; charset=utf-8');
    expect(adminCsv.headers.get('content-disposition')).toContain(
      'attachment; filename="campaign-live-sale-offers.csv"',
    );
    expect(adminCsv.headers.get('cache-control')).toBe('no-store');

    const wrongShop = await app.request('GET', `/seller/v1/campaigns/${campaignIdLive}/results`, {
      actor: sellerWrongShopGrant,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(wrongShop.status).toBe(403);

    const notReadySeller = await app.request(
      'GET',
      `/seller/v1/campaigns/${campaignIdOpen}/results`,
      { actor: sellerWithGrant, audience: STOREFRONT_AUDIENCE },
    );
    expect(notReadySeller.status).toBe(409);

    const sellerRes = await app.request('GET', `/seller/v1/campaigns/${campaignIdLive}/results`, {
      actor: sellerWithGrant,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(sellerRes.status).toBe(200);
    const sellerData = (sellerRes.body as { data: Record<string, unknown> }).data;
    expect(sellerData).not.toHaveProperty('budgetMinor');
    expect(sellerData).not.toHaveProperty('spentMinor');

    const sellerCsv = await app.request(
      'GET',
      `/seller/v1/campaigns/${campaignIdLive}/results/export`,
      { actor: sellerWithGrant, audience: STOREFRONT_AUDIENCE },
    );
    expect(sellerCsv.status).toBe(200);
    expect(sellerCsv.headers.get('content-type')).toContain('text/csv; charset=utf-8');
    expect(sellerCsv.headers.get('cache-control')).toBe('no-store');
  });
});
