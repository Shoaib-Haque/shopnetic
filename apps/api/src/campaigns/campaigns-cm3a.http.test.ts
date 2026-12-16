import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Request } from 'express';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { Permission } from '@shopnetic/auth';
import { AdminCampaignsController } from './campaigns.controller.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { CampaignResultsService } from './campaign-results.service.js';
import { CampaignsService } from './campaigns.service.js';
import { AuditService } from '../audit/audit.service.js';
import { loadApiEnv, type ApiEnv } from '../config/env.js';
import { STAFF_AUDIENCE } from '../identity/access-token.service.js';
import { StorageController } from '../storage/storage.controller.js';
import { StorageService } from '../storage/storage.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';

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

function makeEnv(): ApiEnv {
  return loadApiEnv({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://localhost:5433/test',
    DEV_RATE_LIMIT_DISABLED: 'true',
    STORAGE_PROVIDER: 'local',
    STORAGE_UPLOAD_BASE_URL: 'http://localhost:4000',
    STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
  });
}

describe('CM3a Banner Upload HTTP & Validation', () => {
  let app: HttpApp;
  let storageDir: string;
  let storageService: StorageService;
  let storageController: StorageController;
  let campaignsService: CampaignsService;
  let desktopPng: Buffer;
  let smallPng: Buffer;

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'shopnetic-cm3a-banner-'));
    const env = makeEnv();
    storageService = new StorageService(env);
    storageController = new StorageController(storageService, env);

    desktopPng = await sharp({
      create: { width: 1200, height: 375, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();

    smallPng = await sharp({
      create: { width: 400, height: 200, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();

    const mockPrisma = {
      platformCampaign: {
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      category: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
      campaignEntry: {
        count: vi.fn().mockResolvedValue(0),
        groupBy: vi.fn().mockResolvedValue([]),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn(),
    };
    const mockAudit = { record: vi.fn().mockResolvedValue(undefined) } as object as AuditService;
    campaignsService = new CampaignsService(mockPrisma as never, mockAudit, storageService, env);

    app = await startHttpApp([
      {
        controller: AdminCampaignsController,
        deps: [
          { token: CampaignsService, value: campaignsService },
          { token: CampaignEntriesService, value: {} },
          { token: CampaignResultsService, value: {} },
          { token: StorageService, value: storageService },
        ],
      },
    ]);
  });

  afterAll(async () => {
    await app?.close();
    await rm(storageDir, { recursive: true, force: true });
  });

  it('returns 403 when caller lacks campaign:manage permission on banner-upload-url', async () => {
    const res = await app.request('POST', '/admin/v1/campaigns/banner-upload-url', {
      actor: staffWithoutPerm,
      audience: STAFF_AUDIENCE,
      body: {
        slot: 'desktop',
        fileName: 'hero.png',
        contentType: 'image/png',
        fileSizeBytes: 1024,
      },
    });
    expect(res.status).toBe(403);
  });

  it('issues a signed campaign/ upload URL for admin with permission and rejects wrong types/over 5MB at schema level', async () => {
    const badType = await app.request('POST', '/admin/v1/campaigns/banner-upload-url', {
      actor: adminWithPerm,
      audience: STAFF_AUDIENCE,
      body: {
        slot: 'desktop',
        fileName: 'doc.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 1024,
      },
    });
    expect(badType.status).toBe(422);

    const over5Mb = await app.request('POST', '/admin/v1/campaigns/banner-upload-url', {
      actor: adminWithPerm,
      audience: STAFF_AUDIENCE,
      body: {
        slot: 'desktop',
        fileName: 'huge.png',
        contentType: 'image/png',
        fileSizeBytes: 6 * 1024 * 1024,
      },
    });
    expect(over5Mb.status).toBe(422);

    const okRes = await app.request('POST', '/admin/v1/campaigns/banner-upload-url', {
      actor: adminWithPerm,
      audience: STAFF_AUDIENCE,
      body: {
        slot: 'desktop',
        fileName: 'hero.png',
        contentType: 'image/png',
        fileSizeBytes: desktopPng.length,
      },
    });
    expect(okRes.status).toBe(201);
    const data = (okRes.body as { data: { fileKey: string; publicUrl: string } }).data;
    expect(data.fileKey).toMatch(/^campaign\/[0-9a-f-]+\/.*-desktop-hero\.png$/);
    expect(data.publicUrl).toContain(data.fileKey);
  });

  it('validates uploadLocal campaign/ branch: wrong type, over 5MB, too small, content mismatch, and valid PNG', async () => {
    const upload = async (fileName: string, slot: 'desktop' | 'mobile', buf: Buffer) => {
      const urlRes = await storageService.createCampaignBannerUploadUrl({
        slot,
        fileName,
        contentType: fileName.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
        fileSizeBytes: 1000,
      });
      const parsed = new URL(urlRes.uploadUrl);
      const key = parsed.searchParams.get('key')!;
      const token = parsed.searchParams.get('token')!;
      const expires = parsed.searchParams.get('expires')!;
      const req = { body: buf } as object as Request;
      return { key, call: storageController.uploadLocal(req, key, token, expires) };
    };

    // Wrong type (PDF bytes uploaded to .png key)
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
    await expect((await upload('bad.png', 'desktop', pdfBuf)).call).rejects.toMatchObject({
      code: 'MEDIA_TYPE_INVALID',
      status: 415,
    });

    // File content not matching its type (PNG bytes uploaded to .jpg key)
    await expect((await upload('mismatch.jpg', 'desktop', desktopPng)).call).rejects.toMatchObject({
      code: 'MEDIA_TYPE_INVALID',
      status: 415,
    });

    // Over 5 MB
    const over5MbBuf = Buffer.alloc(5 * 1024 * 1024 + 1, 0);
    await expect((await upload('huge.png', 'desktop', over5MbBuf)).call).rejects.toMatchObject({
      code: 'MEDIA_FILE_TOO_LARGE',
      status: 413,
    });

    // Too small (< 1200x375 desktop)
    await expect((await upload('small.png', 'desktop', smallPng)).call).rejects.toMatchObject({
      code: 'MEDIA_DIMENSIONS_TOO_SMALL',
      status: 422,
    });

    // Valid desktop PNG succeeds and writes file
    const valid = await upload('ok.png', 'desktop', desktopPng);
    await expect(valid.call).resolves.toEqual({ status: 'ok' });
    const readBack = await storageService.readFileBuffer(valid.key);
    expect(readBack.length).toBeGreaterThan(0);
  });

  it('rejects key outside campaign/, missing file, ended campaign edits; allows remove and live banner change', async () => {
    const baseBody = {
      type: 'event' as const,
      slug: 'banner-test-sale',
      name: { en: 'Banner Sale' },
      description: null,
      bannerKey: null,
      bannerMobileKey: null,
      startsAt: '2027-03-01T00:00:00.000Z',
      endsAt: '2027-03-05T00:00:00.000Z',
      minDiscountBps: 1000,
      platformShareBps: 0,
      budgetMinor: null,
      allowSellerContinue: true,
      categoryIds: [],
    };

    // Key outside campaign/
    await expect(
      campaignsService.create(adminWithPerm, {
        ...baseBody,
        bannerKey: 'product/123/img.png',
      }),
    ).rejects.toMatchObject({ status: 422 });

    // Missing file under campaign/
    await expect(
      campaignsService.create(adminWithPerm, {
        ...baseBody,
        bannerKey: `campaign/${randomUUID()}/desktop-missing.png`,
      }),
    ).rejects.toMatchObject({ status: 422 });

    // Upload a valid file for live update + remove tests
    const key = `campaign/${randomUUID()}/desktop-valid.png`;
    await storageService.saveFile(key, desktopPng, 'image/png');

    const now = new Date('2027-03-02T00:00:00.000Z');
    const campaignId = randomUUID();
    const liveRow = {
      id: campaignId,
      type: 'event',
      slug: 'banner-test-sale',
      name: { en: 'Banner Sale' },
      description: null,
      bannerKey: null,
      bannerMobileKey: null,
      startsAt: new Date('2027-03-01T00:00:00.000Z'),
      endsAt: new Date('2027-03-05T00:00:00.000Z'),
      applicationsCloseAt: new Date('2027-02-26T00:00:00.000Z'),
      minDiscountBps: 1000,
      platformShareBps: 0,
      budgetMinor: null,
      spentMinor: 0n,
      allowSellerContinue: true,
      categoryIds: [],
      status: 'live',
      budgetWarnedAt: null,
      budgetUsedUpAt: null,
      budgetUsedUpBellAt: null,
      createdBy: adminWithPerm.accountId,
      createdAt: now,
      updatedAt: now,
    };

    const endedRow = { ...liveRow, status: 'ended' };

    const txMock = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      platformCampaign: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      campaignEntry: {
        count: vi.fn().mockResolvedValue(1),
        groupBy: vi.fn().mockResolvedValue([]),
      },
      category: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    // Inject mock into campaignsService's prisma for update tests
    const svcAny = campaignsService as object as {
      prisma: {
        $transaction: (fn: (tx: typeof txMock) => Promise<unknown>) => Promise<unknown>;
        category: typeof txMock.category;
        campaignEntry: typeof txMock.campaignEntry;
      };
    };
    svcAny.prisma.$transaction = (fn) => fn(txMock);

    // 1. Live campaign allows adding a banner
    txMock.platformCampaign.findUnique.mockResolvedValueOnce(liveRow);
    txMock.platformCampaign.update.mockResolvedValueOnce({ ...liveRow, bannerKey: key });
    const added = await campaignsService.update(
      adminWithPerm,
      campaignId,
      {
        ...baseBody,
        bannerKey: key,
        expectedUpdatedAt: now.toISOString(),
      },
      {},
      now,
    );
    expect(added.bannerKey).toBe(key);
    expect(added.bannerUrl).toBe(`http://localhost:4000/uploads/${key}`);

    // 2. Live campaign allows removing a banner
    txMock.platformCampaign.findUnique.mockResolvedValueOnce({ ...liveRow, bannerKey: key });
    txMock.platformCampaign.update.mockResolvedValueOnce({ ...liveRow, bannerKey: null });
    const removed = await campaignsService.update(
      adminWithPerm,
      campaignId,
      {
        ...baseBody,
        bannerKey: null,
        expectedUpdatedAt: now.toISOString(),
      },
      {},
      now,
    );
    expect(removed.bannerKey).toBeNull();
    expect(removed.bannerUrl).toBeNull();

    // 3. Ended campaign refuses banner change (409 CAMPAIGN_CLOSED)
    txMock.platformCampaign.findUnique.mockResolvedValueOnce(endedRow);
    await expect(
      campaignsService.update(
        adminWithPerm,
        campaignId,
        {
          ...baseBody,
          bannerKey: key,
          expectedUpdatedAt: now.toISOString(),
        },
        {},
        now,
      ),
    ).rejects.toMatchObject({ code: 'CAMPAIGN_CLOSED', status: 409 });
  });
});
