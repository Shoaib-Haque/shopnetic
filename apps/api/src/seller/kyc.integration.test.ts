import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { KycService } from './kyc.service.js';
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

describe.skipIf(!hasDb)('KycService (integration)', () => {
  let prisma: PrismaClient;
  let service: KycService;
  let storage: StorageService;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-kyc-${stamp}-${x}`;

  let sellerAccount: { id: string };
  let sellerId: string;
  let sellerActor: Actor;

  let competitorAccount: { id: string };
  let competitorId: string;
  let competitorActor: Actor;

  let staffAccount: { id: string };
  let staffActor: Actor;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);
    storage = new StorageService(testEnv);
    service = new KycService(pr, storage, audit);

    // Setup Seller 1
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
        legalName: 'Apex KYC Corp',
        type: 'business',
        country: 'US',
        status: 'approved',
        kycStatus: 'unsubmitted',
        shop: {
          create: {
            slug: s('kyc-shop'),
            displayName: 'Apex Shop',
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
          permissions: [Permission.SHOP_MANAGE, Permission.OFFER_MANAGE],
        },
      ],
    };

    // Setup Competitor Seller
    competitorAccount = await prisma.account.create({
      data: {
        email: `${s('competitor')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });

    const competitor = await prisma.seller.create({
      data: {
        accountId: competitorAccount.id,
        legalName: 'Competitor LLC',
        type: 'business',
        country: 'US',
        status: 'approved',
        kycStatus: 'unsubmitted',
      },
    });
    competitorId = competitor.id;

    competitorActor = {
      accountId: competitorAccount.id,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: competitorId,
          permissions: [Permission.SHOP_MANAGE],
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
          permissions: [Permission.SELLER_APPROVE],
        },
      ],
    };
  });

  afterAll(async () => {
    if (!sellerId) return;
    await prisma.kycDocument.deleteMany({ where: { sellerId: { in: [sellerId, competitorId] } } });
    await prisma.shop.deleteMany({ where: { sellerId: { in: [sellerId, competitorId] } } });
    await prisma.seller.deleteMany({ where: { id: { in: [sellerId, competitorId] } } });
    const accountIds = [sellerAccount?.id, competitorAccount?.id, staffAccount?.id].filter(
      Boolean,
    ) as string[];
    if (accountIds.length > 0) {
      await prisma.auditEvent.deleteMany({ where: { actorAccountId: { in: accountIds } } });
      await prisma.account.deleteMany({ where: { id: { in: accountIds } } });
    }
  });

  describe('createUploadUrl & submitDocument', () => {
    it('creates presigned upload URL under seller kyc namespace', async () => {
      const res = await service.createUploadUrl(sellerId, {
        kind: 'government_id',
        fileName: 'passport.jpg',
        contentType: 'image/jpeg',
      });

      expect(res.uploadUrl).toBeDefined();
      expect(res.fileKey).toContain(`kyc/${sellerId}/`);
      expect(res.fileKey).toContain('government_id');
    });

    it('rejects document submission if fileKey does not match seller namespace', async () => {
      await expect(
        service.submitDocument(
          sellerId,
          { kind: 'government_id', fileKey: `kyc/${competitorId}/tampered.jpg` },
          sellerActor,
        ),
      ).rejects.toThrow(/namespace/i);
    });

    it('saves document, sets status to pending, updates seller.kycStatus to pending, and writes audit event', async () => {
      const fileKey = `kyc/${sellerId}/valid-passport-${stamp}.jpg`;
      await storage.saveFile(fileKey, Buffer.from('fake-jpeg-content'));

      const doc = await service.submitDocument(
        sellerId,
        { kind: 'government_id', fileKey },
        sellerActor,
        { ip: '192.168.1.1' },
      );

      expect(doc.id).toBeDefined();
      expect(doc.status).toBe('pending');
      expect(doc.kind).toBe('government_id');

      // Check seller.kycStatus
      const seller = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
      expect(seller.kycStatus).toBe('pending');

      // Check audit event
      const auditEvent = await prisma.auditEvent.findFirst({
        where: { targetId: doc.id, action: 'seller.kyc_document_submitted' },
      });
      expect(auditEvent).toBeDefined();
      expect(auditEvent?.actorAccountId).toBe(sellerActor.accountId);
    });
  });

  describe('getViewUrl', () => {
    it('allows document owner to get short-lived signed view URL', async () => {
      const fileKey = `kyc/${sellerId}/doc-owner-${stamp}.jpg`;
      await storage.saveFile(fileKey, Buffer.from('content'));
      const doc = await service.submitDocument(
        sellerId,
        { kind: 'business_registration', fileKey },
        sellerActor,
      );

      const res = await service.getViewUrl(doc.id, sellerActor);
      expect(res.viewUrl).toContain('storage/view');
      expect(res.viewUrl).toContain(encodeURIComponent(fileKey));
    });

    it('answers 404 to another seller, like an id that does not exist (RV-22)', async () => {
      const fileKey = `kyc/${sellerId}/doc-private-${stamp}.jpg`;
      await storage.saveFile(fileKey, Buffer.from('content'));
      const doc = await service.submitDocument(sellerId, { kind: 'tax_id', fileKey }, sellerActor);

      await expect(service.getViewUrl(doc.id, competitorActor)).rejects.toMatchObject({
        status: 404,
        code: 'KYC_DOCUMENT_NOT_FOUND',
      });
    });

    it('allows staff with SELLER_APPROVE to get signed view URL', async () => {
      const fileKey = `kyc/${sellerId}/doc-staff-${stamp}.jpg`;
      await storage.saveFile(fileKey, Buffer.from('content'));
      const doc = await service.submitDocument(
        sellerId,
        { kind: 'government_id', fileKey },
        sellerActor,
      );

      const res = await service.getViewUrl(doc.id, staffActor);
      expect(res.viewUrl).toBeDefined();
    });
  });

  describe('listQueue & reviewDocument', () => {
    it('lists queue documents with seller metadata', async () => {
      const queue = await service.listQueue({ status: 'pending', limit: 10 });
      expect(queue.items.length).toBeGreaterThanOrEqual(1);

      const target = queue.items.find((i) => i.sellerId === sellerId);
      expect(target).toBeDefined();
      expect(target?.sellerLegalName).toBe('Apex KYC Corp');
      expect(target?.sellerShopName).toBe('Apex Shop');
    });

    it('rejects document with reason, updates seller.kycStatus to rejected_resubmit_needed', async () => {
      const fileKey = `kyc/${sellerId}/reject-test-${stamp}.jpg`;
      await storage.saveFile(fileKey, Buffer.from('blurry-id'));
      const doc = await service.submitDocument(
        sellerId,
        { kind: 'government_id', fileKey },
        sellerActor,
      );

      const reviewed = await service.reviewDocument(
        doc.id,
        { decision: 'reject', rejectReason: 'Document image is too blurry to read legal name' },
        staffActor,
        { ip: '10.0.0.1' },
      );

      expect(reviewed.status).toBe('rejected_resubmit_needed');
      expect(reviewed.rejectReason).toContain('blurry');

      const seller = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
      expect(seller.kycStatus).toBe('rejected_resubmit_needed');

      const auditEvent = await prisma.auditEvent.findFirst({
        where: { targetId: doc.id, action: 'seller.kyc_document_rejected' },
      });
      expect(auditEvent).toBeDefined();
      expect(auditEvent?.reason).toContain('blurry');
    });

    it('counts a refusal saved by another staff member at the same moment (RV-22)', async () => {
      const kinds = ['government_id', 'business_registration', 'tax_id'] as const;
      const ids: string[] = [];
      for (const kind of kinds) {
        const fileKey = `kyc/${sellerId}/race-${kind}-${stamp}.jpg`;
        await storage.saveFile(fileKey, Buffer.from('content'));
        ids.push((await service.submitDocument(sellerId, { kind, fileKey }, sellerActor)).id);
      }
      const [first = '', second = '', third = ''] = ids;
      await service.reviewDocument(first, { decision: 'verify' }, staffActor);
      await service.reviewDocument(second, { decision: 'verify' }, staffActor);

      // The other review holds the seller, refuses the second document and saves a moment later.
      let approving: Promise<unknown> = Promise.resolve();
      await prisma.$transaction(async (tx) => {
        await tx.seller.update({
          where: { id: sellerId },
          data: { kycStatus: 'rejected_resubmit_needed' },
        });
        approving = service.reviewDocument(third, { decision: 'verify' }, staffActor);
        await new Promise((done) => setTimeout(done, 300));
        await tx.kycDocument.update({
          where: { id: second },
          data: { status: 'rejected_resubmit_needed' },
        });
      });
      await approving;

      const seller = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
      expect(seller.kycStatus).toBe('rejected_resubmit_needed');
    });

    it('verifies all 3 document kinds and sets seller.kycStatus to verified', async () => {
      // 1. Submit and verify government_id
      const f1 = `kyc/${sellerId}/v-gov-${stamp}.jpg`;
      await storage.saveFile(f1, Buffer.from('valid-gov'));
      const doc1 = await service.submitDocument(
        sellerId,
        { kind: 'government_id', fileKey: f1 },
        sellerActor,
      );
      await service.reviewDocument(doc1.id, { decision: 'verify' }, staffActor);

      // 2. Submit and verify business_registration
      const f2 = `kyc/${sellerId}/v-biz-${stamp}.jpg`;
      await storage.saveFile(f2, Buffer.from('valid-biz'));
      const doc2 = await service.submitDocument(
        sellerId,
        { kind: 'business_registration', fileKey: f2 },
        sellerActor,
      );
      await service.reviewDocument(doc2.id, { decision: 'verify' }, staffActor);

      // 3. Submit and verify tax_id
      const f3 = `kyc/${sellerId}/v-tax-${stamp}.jpg`;
      await storage.saveFile(f3, Buffer.from('valid-tax'));
      const doc3 = await service.submitDocument(
        sellerId,
        { kind: 'tax_id', fileKey: f3 },
        sellerActor,
      );
      await service.reviewDocument(doc3.id, { decision: 'verify' }, staffActor);

      // Check seller.kycStatus is now verified!
      const seller = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
      expect(seller.kycStatus).toBe('verified');
    });
  });
});
