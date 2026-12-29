import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Request } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { updateMyShopRequestSchema, type ShopPictureKind } from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { loadApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StorageController } from '../storage/storage.controller.js';
import { StorageService } from '../storage/storage.service.js';
import { SellerService } from './seller.service.js';
import { ShopPictureService } from './shop-picture.service.js';

const OUTSIDE = 'https://old-host.example/a.png';

describe.skipIf(!process.env['DATABASE_URL'])('shop logo and banner (RV-27, integration)', () => {
  let prisma: PrismaClient;
  let sellers: SellerService;
  let pictures: ShopPictureService;
  let storage: StorageService;
  let upload: StorageController;
  // Fixed before any setup: a delete by an undefined id would match every row.
  const sellerId = randomUUID();
  const owner: Actor = {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [
      {
        role: 'SELLER',
        scopeType: 'seller',
        scopeId: sellerId,
        permissions: [Permission.SHOP_MANAGE],
      },
    ],
  };
  const folders = new Set<string>();

  const image = (width: number, height: number): Promise<Buffer> =>
    sharp({ create: { width, height, channels: 3, background: '#336699' } })
      .png()
      .toBuffer();

  async function put(
    accountId: string,
    kind: ShopPictureKind,
    body: Buffer,
    fileName = 'me.png',
  ): Promise<string> {
    const answer = await pictures.createUploadUrl(accountId, {
      kind,
      fileName,
      contentType: 'image/png',
      fileSizeBytes: body.length,
    });
    folders.add(dirname(storage.assertSafeStorageKey(answer.fileKey)));
    const query = new URL(answer.uploadUrl).searchParams;
    const req: Request = Object.assign(Object.create(null), { body });
    await upload.uploadLocal(
      req,
      answer.fileKey,
      query.get('token') ?? '',
      query.get('expires') ?? '',
    );
    return answer.fileKey;
  }
  const stored = () => prisma.shop.findUniqueOrThrow({ where: { sellerId } });

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    storage = new StorageService(
      loadApiEnv({
        ...process.env,
        NODE_ENV: 'test',
        STORAGE_PROVIDER: 'local',
        REKOGNITION_ENABLED: 'false',
      }),
    );
    upload = new StorageController(storage);
    pictures = new ShopPictureService(storage);
    sellers = new SellerService(pr, new AuditService(pr), undefined, undefined, pictures);
    await prisma.account.create({
      data: {
        id: owner.accountId,
        email: `shop-pic-${randomUUID()}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: owner.accountId,
        legalName: 'Picture Shop',
        type: 'business',
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: `pic-${randomUUID()}`,
            displayName: 'Pic',
            logoUrl: OUTSIDE,
            bannerUrl: OUTSIDE,
          },
        },
      },
    });
  });

  afterAll(async () => {
    for (const folder of folders) await rm(folder, { recursive: true, force: true });
    await prisma.shop.deleteMany({ where: { sellerId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: owner.accountId } });
    await prisma.account.deleteMany({ where: { id: owner.accountId } });
    await prisma.$disconnect();
  });

  it('a save without pictures keeps the old outside address', async () => {
    const saved = await sellers.updateMyShop(owner, { displayName: 'Pic 2' }, {});
    expect(saved.shop).toMatchObject({ logoUrl: OUTSIDE, bannerUrl: OUTSIDE });
  });

  it('a new shop name also reaches the buy box; a refused save changes neither', async () => {
    const mine = randomUUID();
    const other = randomUUID();
    await prisma.buybox.createMany({
      data: [
        { variantId: mine, winningSellerId: sellerId, winningSellerName: 'Old name' },
        { variantId: other, winningSellerId: randomUUID(), winningSellerName: 'Other shop' },
      ],
    });
    const name = async (variantId: string) =>
      (await prisma.buybox.findUniqueOrThrow({ where: { variantId } })).winningSellerName;
    try {
      await sellers.updateMyShop(owner, { displayName: 'Pic 3' }, {});
      expect(await name(mine)).toBe('Pic 3');
      expect(await name(other)).toBe('Other shop');
      const expectedUpdatedAt = new Date(0).toISOString();
      await expect(
        sellers.updateMyShop(owner, { displayName: 'Pic 4', expectedUpdatedAt }, {}),
      ).rejects.toMatchObject({ status: 409 });
      expect(await name(mine)).toBe('Pic 3');
      expect((await stored()).displayName).toBe('Pic 3');
    } finally {
      await prisma.buybox.deleteMany({ where: { variantId: { in: [mine, other] } } });
    }
  });

  it('stores the key of an own upload and answers with its address', async () => {
    const logoKey = await put(owner.accountId, 'logo', await image(300, 300));
    const saved = await sellers.updateMyShop(owner, { logoKey }, {});
    expect((await stored()).logoUrl).toBe(logoKey);
    expect(saved.shop?.logoUrl).toMatch(/^https?:\/\//);
    expect(saved.shop?.logoUrl).toContain(logoKey);
    expect(saved.shop?.bannerUrl).toBe(OUTSIDE);
  });

  it('null removes a picture', async () => {
    const saved = await sellers.updateMyShop(owner, { bannerKey: null }, {});
    expect(saved.shop?.bannerUrl).toBeNull();
  });

  it('an outside address is not a valid key, and an old address field changes nothing', async () => {
    expect(updateMyShopRequestSchema.safeParse({ logoKey: OUTSIDE }).success).toBe(false);
    const parsed = updateMyShopRequestSchema.parse({ displayName: 'Pic 3', bannerUrl: OUTSIDE });
    const saved = await sellers.updateMyShop(owner, parsed, {});
    expect(saved.shop?.bannerUrl).toBeNull();
  });

  it("refuses another account's picture, a missing file and a logo used as banner", async () => {
    const before = await stored();
    const foreign = await put(randomUUID(), 'logo', await image(300, 300));
    const missing = `shop/${owner.accountId}/1-ab-logo.png`;
    for (const logoKey of [foreign, missing]) {
      await expect(sellers.updateMyShop(owner, { logoKey }, {})).rejects.toMatchObject({
        status: 422,
      });
    }
    const logo = await put(owner.accountId, 'logo', await image(300, 300));
    await expect(sellers.updateMyShop(owner, { bannerKey: logo }, {})).rejects.toMatchObject({
      code: 'MEDIA_DIMENSIONS_TOO_SMALL',
    });
    expect((await stored()).logoUrl).toBe(before.logoUrl);
  });

  it('the upload itself refuses small, broken and prohibited pictures', async () => {
    const small = await image(100, 100);
    await expect(put(owner.accountId, 'logo', small)).rejects.toMatchObject({
      code: 'MEDIA_DIMENSIONS_TOO_SMALL',
    });
    await expect(
      put(owner.accountId, 'logo', Buffer.from('<svg onload="x"/>')),
    ).rejects.toMatchObject({ code: 'MEDIA_TYPE_INVALID' });
    await expect(
      put(owner.accountId, 'logo', await image(300, 300), 'fail_moderation.png'),
    ).rejects.toMatchObject({ code: 'MEDIA_CONTENT_PROHIBITED' });
  });
});
