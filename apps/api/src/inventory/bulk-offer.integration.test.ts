import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { BULK_IMPORT_MAX_ROWS } from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { BulkOfferService } from './bulk-offer.service.js';
import { BulkImportQueueService } from '../queue/bulk-import-queue.service.js';
import type { BulkImportJob } from '@shopnetic/events';
import { stringifyCsv } from '../common/csv.js';
import { AppError } from '../common/app-error.js';
import type { ApiEnv } from '../config/env.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

const testEnv: ApiEnv = {
  NODE_ENV: 'test',
  PORT: 4000,
  APP_VERSION: '0.0.0',
  DATABASE_URL: process.env['DATABASE_URL'] || 'postgresql://localhost:5433/test',
  REDIS_URL: 'redis://localhost:6380',
  JWT_ISSUER: 'https://shopnetic.local',
  JWT_ACCESS_TTL_SECONDS: 900,
  AUTH_REFRESH_TTL_DAYS: 30,
  AUTH_STAFF_REFRESH_TTL_HOURS: 8,
  REFRESH_ROTATION_GRACE_SECONDS: 15,
  VERIFICATION_TTL_HOURS: 24,
  PASSWORD_RESET_TTL_HOURS: 1,
  TOTP_ISSUER: 'Shopnetic',
  TOTP_WINDOW_STEPS: 1,
  APP_WEB_URL: 'http://localhost:3000',
  ADMIN_WEB_URL: 'http://localhost:3002',
  ADMIN_BASE_PATH: 'x7f2k9t3m1qp',
  CORS_ALLOWED_ORIGINS: '',
  CORS_ALLOW_LAN_IN_DEV: false,
  PASSWORD_BREACH_CHECK: false,
  DEV_AUTH_RELAXED: false,
  DEV_RATE_LIMIT_DISABLED: false,
  DEV_RESPONSE_DELAY_MS: 0,
  DEV_RESPONSE_DELAY_ROUTES: '',
  DEV_FAULT_STATUS: 0,
  DEV_FAULT_ROUTES: '',
  DEV_FAULT_BODY: 'envelope',
  STORAGE_PROVIDER: 'local',
  STORAGE_BUCKET: 'media',
  STORAGE_REGION: 'us-east-1',
  STORAGE_UPLOAD_BASE_URL: 'http://localhost:4000',
  STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
  STORAGE_FORCE_PATH_STYLE: true,
  REKOGNITION_ENABLED: false,
  REKOGNITION_REGION: 'us-east-1',
  REKOGNITION_MIN_CONFIDENCE: 80,
  MEILISEARCH_HOST: 'http://localhost:7700',
  MEILISEARCH_API_KEY: 'shopnetic_master_key_dev',
  MEILISEARCH_INDEX_PRODUCTS: 'products',
  CART_LINE_QTY_CAP: 10,
  PAYMENT_PROVIDER: 'fake',
  TAX_PROVIDER: 'fake',
  TAX_FAKE_RATE_BPS: 825,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
};

describe.skipIf(!hasDb)('BulkOfferService (integration)', () => {
  let prisma: PrismaClient;
  let service: BulkOfferService;
  let storage: StorageService;
  let queueMock: BulkImportQueueService;
  const enqueuedJobs: Array<unknown> = [];

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-bulk-${stamp}-${x}`;

  let sellerAccount: { id: string };
  let sellerId: string;
  let sellerActor: Actor;
  let staffAccount: { id: string };
  let staffActor: Actor;

  let _warehouseId: string;
  let warehouseName: string;
  let publishedSku: string;
  let draftSku: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);
    storage = new StorageService(testEnv);

    class MockQueue extends BulkImportQueueService {
      constructor() {
        super(testEnv);
      }
      override async enqueueBulkImport(job: BulkImportJob): Promise<void> {
        enqueuedJobs.push(job);
      }
      override async onModuleDestroy(): Promise<void> {}
    }

    queueMock = new MockQueue();

    service = new BulkOfferService(pr, storage, queueMock, audit);

    // Setup Seller
    sellerAccount = await prisma.account.create({
      data: {
        email: `${s('seller')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });

    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccount.id,
        legalName: 'Bulk Import Seller LLC',
        type: 'business',
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: s('bulk-shop'),
            displayName: 'Bulk Shop',
          },
        },
      },
    });
    sellerId = seller.id;

    sellerActor = {
      accountId: sellerAccount.id,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: sellerId,
          permissions: [Permission.OFFER_MANAGE],
        },
      ],
    };

    // Setup Staff Actor
    staffAccount = await prisma.account.create({
      data: {
        email: `${s('staff')}@shopnetic.test`,
        plane: 'staff',
        status: 'active',
      },
    });

    staffActor = {
      accountId: staffAccount.id,
      plane: 'staff',
      grants: [
        {
          role: 'ADMIN',
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.OFFER_MANAGE],
        },
      ],
    };

    // Setup Warehouse
    warehouseName = `Main Hub ${stamp}`;
    const wh = await prisma.warehouse.create({
      data: {
        sellerId,
        name: warehouseName,
        isDefault: true,
        address: {
          country: 'US',
          stateOrProvince: 'CA',
          city: 'San Francisco',
          postalCode: '94105',
          addressLine1: '100 Market St',
        },
      },
    });
    _warehouseId = wh.id;

    // Setup Category
    const category = await prisma.category.create({
      data: {
        slug: s('cat'),
        nameI18n: { en: `Bulk Category ${stamp}` },
        brandRequirement: 'none',
      },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      category.id.replace(/-/g, ''),
      category.id,
    );

    // Setup Published Product & Variant
    publishedSku = `SKU-PUB-${stamp}`;
    const pubProd = await prisma.product.create({
      data: {
        categoryId: category.id,
        status: 'active',
        titleI18n: { en: 'Published Bulk Test Product' },
        slug: s('pub-prod'),
      },
    });
    await prisma.variant.create({
      data: {
        productId: pubProd.id,
        skuCode: publishedSku,
        comboSignature: '',
        status: 'active',
      },
    });

    // Setup Draft Product & Variant
    draftSku = `SKU-DRAFT-${stamp}`;
    const draftProd = await prisma.product.create({
      data: {
        categoryId: category.id,
        status: 'draft',
        titleI18n: { en: 'Draft Bulk Test Product' },
        slug: s('draft-prod'),
      },
    });
    await prisma.variant.create({
      data: {
        productId: draftProd.id,
        skuCode: draftSku,
        comboSignature: '',
        status: 'active',
      },
    });
  });

  afterAll(async () => {
    // Cleanup created test records
    if (!sellerId) return;
    await prisma.importJob.deleteMany({ where: { sellerId } });
    await prisma.stock.deleteMany({ where: { warehouse: { sellerId } } });
    await prisma.offer.deleteMany({ where: { sellerId } });
    await prisma.warehouse.deleteMany({ where: { sellerId } });
    await prisma.shop.deleteMany({ where: { sellerId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    if (sellerAccount?.id || staffAccount?.id) {
      const accountIds = [sellerAccount?.id, staffAccount?.id].filter(Boolean) as string[];
      await prisma.auditEvent.deleteMany({
        where: { actorAccountId: { in: accountIds } },
      });
      await prisma.account.deleteMany({
        where: { id: { in: accountIds } },
      });
    }
  });

  describe('getTemplate', () => {
    it('returns CSV template with default warehouse name for seller', async () => {
      const csv = await service.getTemplate(sellerId);
      expect(csv).toContain(
        'variantSku,priceMinor,currency,condition,conditionNotes,handlingDays,minQty,maxQty,warehouseName,initialStock',
      );
      expect(csv).toContain(warehouseName);
    });

    it('returns generic CSV template without sellerId', async () => {
      const csv = await service.getTemplate();
      expect(csv).toContain('Default Warehouse');
    });
  });

  describe('dryRun', () => {
    it('fails if file is empty', async () => {
      const fileKey = `import/test-empty-${stamp}.csv`;
      await storage.saveFile(fileKey, Buffer.from(''));

      await expect(service.dryRun(fileKey, sellerActor)).rejects.toThrow(AppError);
    });

    it('fails if file headers are missing required fields', async () => {
      const fileKey = `import/test-bad-headers-${stamp}.csv`;
      const csv = 'foo,bar,baz\n1,2,3';
      await storage.saveFile(fileKey, Buffer.from(csv));

      await expect(service.dryRun(fileKey, sellerActor)).rejects.toThrow(
        /missing required headers/i,
      );
    });

    it('fails if row count exceeds 2,000 max row limit', async () => {
      const fileKey = `import/test-large-${stamp}.csv`;
      const rows: string[][] = [['variantSku', 'priceMinor', 'currency']];
      for (let i = 0; i <= BULK_IMPORT_MAX_ROWS + 1; i++) {
        rows.push([`SKU-${i}`, '1000', 'USD']);
      }
      const csv = stringifyCsv(rows);
      await storage.saveFile(fileKey, Buffer.from(csv));

      await expect(service.dryRun(fileKey, sellerActor)).rejects.toThrow(
        /exceeds the maximum allowed limit of 2000 rows/i,
      );
    });

    it('validates SKU existence, product status, warehouse existence, and format errors', async () => {
      const fileKey = `import/test-validation-${stamp}.csv`;
      const rows = [
        [
          'variantSku',
          'priceMinor',
          'currency',
          'condition',
          'conditionNotes',
          'handlingDays',
          'minQty',
          'maxQty',
          'warehouseName',
          'initialStock',
        ],
        [publishedSku, '2999', 'USD', 'new', 'Brand new', '2', '1', '10', warehouseName, '50'], // valid
        ['SKU-NON-EXISTENT', '1500', 'USD', 'new', '', '1', '1', '5', warehouseName, '10'], // missing variant
        [draftSku, '1999', 'USD', 'new', '', '1', '1', '5', warehouseName, '10'], // draft product
        [
          publishedSku,
          '-100',
          'INVALID_CURRENCY',
          'invalid_condition',
          '',
          '99',
          '10',
          '2',
          'Non-Existent WH',
          '-5',
        ], // multiple format errors
      ];
      const csv = stringifyCsv(rows);
      await storage.saveFile(fileKey, Buffer.from(csv));

      const res = await service.dryRun(fileKey, sellerActor);
      expect(res.totalRows).toBe(4);
      expect(res.validRows).toBe(1);
      expect(res.invalidRows).toBeGreaterThanOrEqual(3);

      // Verify row 3 has variant not found error
      const row3Error = res.errors.find((e) => e.rowNumber === 3);
      expect(row3Error?.error).toMatch(/not found/i);

      // Verify row 4 has base product not active error
      const row4Error = res.errors.find((e) => e.rowNumber === 4);
      expect(row4Error?.error).toMatch(/not active/i);

      // Verify row 5 has format / warehouse errors
      const row5Error = res.errors.find((e) => e.rowNumber === 5);
      expect(row5Error).toBeDefined();
    });

    it('the check before the import refuses price 0 and digital goods without the switch', async () => {
      const variant = await prisma.variant.findFirstOrThrow({ where: { skuCode: publishedSku } });
      const kind = (k: 'physical' | 'digital_file') =>
        prisma.product.update({ where: { id: variant.productId }, data: { kind: k } });
      const fileKey = `import/test-rules-${stamp}.csv`;
      const check = async (price: string) => {
        const rows = [
          ['variantSku', 'priceMinor', 'currency'],
          [publishedSku, price, 'USD'],
        ];
        await storage.saveFile(fileKey, Buffer.from(stringifyCsv(rows)));
        return (await service.dryRun(fileKey, sellerActor)).errors.map((e) => e.error);
      };
      expect(await check('0')).toEqual(['price must be more than 0']);
      expect(await check('1999')).toEqual([]);
      await kind('digital_file');
      expect(await check('1999')).toEqual(['this seller may not sell digital goods']);
      await kind('physical');
    });

    it('bulk import validates handlingDays (6 -> field error naming handlingDays, 5 -> ok)', async () => {
      const fileKey = `import/test-handling-days-${stamp}.csv`;
      const rows = [
        [
          'variantSku',
          'priceMinor',
          'currency',
          'condition',
          'conditionNotes',
          'handlingDays',
          'minQty',
          'maxQty',
          'warehouseName',
          'initialStock',
        ],
        [publishedSku, '2999', 'USD', 'new', '', '5', '1', '10', warehouseName, '10'], // valid 5
        [publishedSku, '2999', 'USD', 'new', '', '6', '1', '10', warehouseName, '10'], // invalid 6
      ];
      const csv = stringifyCsv(rows);
      await storage.saveFile(fileKey, Buffer.from(csv));

      const res = await service.dryRun(fileKey, sellerActor);
      expect(res.totalRows).toBe(2);
      expect(res.validRows).toBe(1);
      expect(res.invalidRows).toBe(1);

      const errRow = res.errors.find((e) => e.rowNumber === 3);
      expect(errRow).toBeDefined();
      expect(errRow?.error).toMatch(/handlingDays/i);
    });
  });

  describe('commit and job polling', () => {
    it('creates ImportJob with status queued and enqueues BullMQ task with dual actor attribution', async () => {
      const fileKey = `import/test-commit-${stamp}.csv`;
      const rows = [
        ['variantSku', 'priceMinor', 'currency', 'warehouseName', 'initialStock'],
        [publishedSku, '3500', 'USD', warehouseName, '20'],
      ];
      await storage.saveFile(fileKey, Buffer.from(stringifyCsv(rows)));

      // Staff commits on behalf of seller
      const commitRes = await service.commit(fileKey, staffActor, sellerId, { ip: '127.0.0.1' });

      expect(commitRes.jobId).toBeDefined();

      // Check DB record
      const job = await service.getJob(commitRes.jobId, staffActor);
      expect(job.id).toBe(commitRes.jobId);
      expect(job.sellerId).toBe(sellerId);
      expect(job.actorId).toBe(staffActor.accountId);
      expect(job.status).toBe('pending');

      // Check queue call
      expect(enqueuedJobs).toHaveLength(1);
      expect(enqueuedJobs[0]).toEqual(
        expect.objectContaining({
          importJobId: commitRes.jobId,
          sellerId,
          fileKey,
          actorId: staffActor.accountId,
        }),
      );
    });
  });

  describe('exportOffers', () => {
    it('exports CSV of seller offers matching query', async () => {
      // First ensure an offer exists
      const variant = await prisma.variant.findFirstOrThrow({
        where: { skuCode: publishedSku },
      });
      await prisma.offer.create({
        data: {
          sellerId,
          variantId: variant.id,
          priceMinor: 4500,
          currency: 'USD',
          status: 'active',
          condition: 'new',
          handlingDays: 2,
        },
      });

      const csv = await service.exportOffers({ status: 'all' }, sellerActor);
      expect(csv).toContain('variantSku,productTitle,priceMinor,currency');
      expect(csv).toContain(publishedSku);
      expect(csv).toContain('4500');

      // plan/53 SD4: staff get one product's offers from every shop, with the shop name.
      const staff: Actor = {
        accountId: randomUUID(),
        plane: 'staff',
        grants: [
          {
            role: Role.ADMIN,
            scopeType: 'global',
            scopeId: null,
            permissions: ROLE_PERMISSIONS[Role.ADMIN],
          },
        ],
      };
      const query = { status: 'all' as const, productId: variant.productId };
      const byProduct = await service.exportOffers(query, staff);
      expect(byProduct).toContain('shopName,offerId,variantSku');
      expect(byProduct).toContain(publishedSku);
      // A seller's own productId is ignored: still only their shop, without the column.
      expect(await service.exportOffers(query, sellerActor)).toBe(csv);
    });
  });
});
