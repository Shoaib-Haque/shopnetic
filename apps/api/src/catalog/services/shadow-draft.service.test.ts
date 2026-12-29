import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../../audit/audit.service.js';
import type { MailQueueService } from '../../queue/mail-queue.service.js';
import { ShadowDraftService, humanizeFieldLabel } from './shadow-draft.service.js';
import { SensitivityClassificationService } from './sensitivity-classification.service.js';
import { Permission, type Actor } from '@shopnetic/auth';
import { AppError } from '../../common/app-error.js';

describe('ShadowDraftService (plan/32 §6)', () => {
  const staffActor: Actor = {
    plane: 'staff',
    accountId: 'staff_acc_1',
    grants: [
      {
        scopeType: 'global',
        scopeId: null,
        role: 'SUPER_ADMIN',
        permissions: [Permission.PRODUCT_APPROVE, Permission.PRODUCT_MANAGE],
      },
    ],
  };

  const sellerActor: Actor = {
    plane: 'marketplace',
    accountId: 'seller_acc_1',
    grants: [],
  };

  const meta = { correlationId: 'corr-1', ip: '127.0.0.1', userAgent: 'test-agent' };

  const classification = new SensitivityClassificationService();

  function makeService(prismaMock: unknown, auditMock?: unknown, mailQueueMock?: unknown) {
    return new ShadowDraftService(
      prismaMock as PrismaService,
      (auditMock ?? { record: vi.fn().mockResolvedValue(undefined) }) as AuditService,
      classification,
      undefined,
      mailQueueMock as MailQueueService | undefined,
    );
  }

  describe('upsertShadowDraft', () => {
    it('creates fresh shadow draft when none exists', async () => {
      const createdRow = {
        id: 'draft-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: { titleI18n: { en: 'New Name' } },
        changedFields: ['titleI18n'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        rejectionReason: null,
        lastReviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        appliedAt: null,
        createdAt: new Date('2026-11-10T12:00:00Z'),
        updatedAt: new Date('2026-11-10T12:00:00Z'),
        product: { titleI18n: { en: 'Old Name' }, slug: 'old-name' },
      };

      const prismaMock = {
        productShadowDraft: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue(createdRow),
        },
      };

      const auditMock = { record: vi.fn().mockResolvedValue(undefined) };
      const service = makeService(prismaMock, auditMock);

      const result = await service.upsertShadowDraft(
        {
          ownerType: 'product',
          ownerId: 'prod-1',
          productId: 'prod-1',
          proposedChanges: { titleI18n: { en: 'New Name' } },
          changedFields: ['titleI18n'],
          actor: sellerActor,
        },
        meta,
      );

      expect(result.id).toBe('draft-1');
      expect(result.status).toBe('pending_review');
      expect(result.proposedByType).toBe('seller');
      expect(prismaMock.productShadowDraft.create).toHaveBeenCalledOnce();
      expect(auditMock.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'catalog.draft_created',
          targetId: 'draft-1',
        }),
      );
    });

    it('batches concurrent edits into existing pending_review draft (latest edit wins)', async () => {
      const existingPending = {
        id: 'draft-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: { titleI18n: { en: 'First Update' }, brandId: 'brand-1' },
        changedFields: ['titleI18n', 'brandId'],
        product: { titleI18n: { en: 'Live Name' }, slug: 'live-slug' },
      };

      const updatedRow = {
        ...existingPending,
        snapshot: { titleI18n: { en: 'Second Update' }, brandId: 'brand-1' },
        changedFields: ['titleI18n', 'brandId'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        rejectionReason: null,
        lastReviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        appliedAt: null,
        createdAt: new Date('2026-11-10T12:00:00Z'),
        updatedAt: new Date('2026-11-10T12:05:00Z'),
      };

      const prismaMock = {
        productShadowDraft: {
          findFirst: vi.fn().mockResolvedValue(existingPending),
          update: vi.fn().mockResolvedValue(updatedRow),
        },
      };

      const service = makeService(prismaMock);
      const result = await service.upsertShadowDraft(
        {
          ownerType: 'product',
          ownerId: 'prod-1',
          productId: 'prod-1',
          proposedChanges: { titleI18n: { en: 'Second Update' } },
          changedFields: ['titleI18n'],
          actor: sellerActor,
        },
        meta,
      );

      expect(result.id).toBe('draft-1');
      expect(prismaMock.productShadowDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'draft-1' },
          data: expect.objectContaining({
            snapshot: { titleI18n: { en: 'Second Update' }, brandId: 'brand-1' },
            changedFields: ['titleI18n', 'brandId'],
          }),
        }),
      );
    });

    it('reopens rejected draft on resubmission', async () => {
      const existingRejected = {
        id: 'draft-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'rejected',
        snapshot: { titleI18n: { en: 'Bad Title' } },
        changedFields: ['titleI18n'],
        rejectionReason: 'inappropriate',
        product: { titleI18n: { en: 'Live Name' }, slug: 'live-slug' },
      };

      const reopenedRow = {
        ...existingRejected,
        status: 'pending_review',
        snapshot: { titleI18n: { en: 'Fixed Title' } },
        changedFields: ['titleI18n'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        rejectionReason: null,
        lastReviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        appliedAt: null,
        createdAt: new Date('2026-11-10T12:00:00Z'),
        updatedAt: new Date('2026-11-10T12:10:00Z'),
      };

      const prismaMock = {
        productShadowDraft: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(null) // no pending
            .mockResolvedValueOnce(existingRejected), // found rejected
          update: vi.fn().mockResolvedValue(reopenedRow),
        },
      };

      const service = makeService(prismaMock);
      const result = await service.upsertShadowDraft(
        {
          ownerType: 'product',
          ownerId: 'prod-1',
          productId: 'prod-1',
          proposedChanges: { titleI18n: { en: 'Fixed Title' } },
          changedFields: ['titleI18n'],
          actor: sellerActor,
        },
        meta,
      );

      expect(result.status).toBe('pending_review');
      expect(prismaMock.productShadowDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'draft-1' },
          data: expect.objectContaining({
            status: 'pending_review',
            rejectionReason: null,
            lastReviewNote: null,
          }),
        }),
      );
    });

    it('does not resurrect previously-rejected fields when reopening a rejected draft with a new edit', async () => {
      const existingRejected = {
        id: 'draft-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'rejected',
        snapshot: { slug: 'rejected-slug', titleI18n: { en: 'Rejected Title' } },
        changedFields: ['slug', 'titleI18n'],
        rejectionReason: 'inappropriate',
        product: { titleI18n: { en: 'Live Name' }, slug: 'live-slug' },
      };

      const reopenedRow = {
        ...existingRejected,
        status: 'pending_review',
        snapshot: { titleI18n: { en: 'Brand New Title' } },
        changedFields: ['titleI18n'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        rejectionReason: null,
        lastReviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        appliedAt: null,
        createdAt: new Date('2026-11-10T12:00:00Z'),
        updatedAt: new Date('2026-11-10T12:15:00Z'),
      };

      const prismaMock = {
        productShadowDraft: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(null) // no pending
            .mockResolvedValueOnce(existingRejected), // found rejected
          update: vi.fn().mockResolvedValue(reopenedRow),
        },
      };

      const service = makeService(prismaMock);
      const result = await service.upsertShadowDraft(
        {
          ownerType: 'product',
          ownerId: 'prod-1',
          productId: 'prod-1',
          proposedChanges: { titleI18n: { en: 'Brand New Title' } },
          changedFields: ['titleI18n'],
          actor: sellerActor,
        },
        meta,
      );

      expect(result.status).toBe('pending_review');
      expect(prismaMock.productShadowDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'draft-1' },
          data: expect.objectContaining({
            status: 'pending_review',
            snapshot: { titleI18n: { en: 'Brand New Title' } },
            changedFields: ['titleI18n'],
          }),
        }),
      );
      const updateCall = prismaMock.productShadowDraft.update.mock.calls[0]?.[0];
      expect(updateCall?.data?.snapshot).not.toHaveProperty('slug');
    });
  });

  describe('reviewDraft', () => {
    it('throws 403 if actor lacks Permission.PRODUCT_APPROVE', async () => {
      const noPermActor: Actor = {
        plane: 'staff',
        accountId: 'staff_no_perm',
        grants: [],
      };

      const service = makeService({});
      await expect(
        service.reviewDraft(
          'draft-1',
          noPermActor,
          { action: 'approve', expectedUpdatedAt: '2026-11-10T12:00:00.000Z' },
          meta,
        ),
      ).rejects.toThrow(AppError);
    });

    it('throws 409 on OCC conflict when expectedUpdatedAt mismatches', async () => {
      const pendingDraft = {
        id: 'draft-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
      };

      const service = makeService(prismaMock);
      await expect(
        service.reviewDraft(
          'draft-1',
          staffActor,
          { action: 'approve', expectedUpdatedAt: '2026-11-10T11:00:00.000Z' },
          meta,
        ),
      ).rejects.toThrow('concurrently');
    });

    it('approves draft fully: applies snapshot to live row and emits outbox event', async () => {
      const pendingDraft = {
        id: 'draft-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          titleI18n: { en: 'Approved Title' },
          slug: 'approved-title',
        },
        changedFields: ['titleI18n', 'slug'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
        createdAt: new Date('2026-11-10T11:00:00.000Z'),
        product: { titleI18n: { en: 'Old Title' }, slug: 'old-title' },
      };

      const approvedRow = {
        ...pendingDraft,
        status: 'approved',
        appliedAt: new Date('2026-11-10T12:05:00.000Z'),
        reviewedBy: 'staff_acc_1',
        reviewedAt: new Date('2026-11-10T12:05:00.000Z'),
        lastReviewNote: 'Looks great',
      };

      const txMock = {
        product: {
          update: vi.fn().mockResolvedValue({}),
        },
        productShadowDraft: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue(approvedRow),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      };

      const service = makeService(prismaMock);
      const result = await service.reviewDraft(
        'draft-1',
        staffActor,
        {
          action: 'approve',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          reviewNote: 'Looks great',
        },
        meta,
      );

      expect(result.status).toBe('approved');
      expect(txMock.productShadowDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'approved',
            rejectionReason: null,
            lastReviewNote: 'Looks great',
          }),
        }),
      );
      expect(txMock.product.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'prod-1' },
          data: expect.objectContaining({
            titleI18n: { en: 'Approved Title' },
            slug: 'approved-title',
          }),
        }),
      );
      expect(txMock.catalogOutbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: 'catalog.draft_approved',
          }),
        }),
      );
    });

    it('rejects draft: live entity remains untouched and rejection reason recorded', async () => {
      const pendingDraft = {
        id: 'draft-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: { titleI18n: { en: 'Spam Title' } },
        changedFields: ['titleI18n'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
        createdAt: new Date('2026-11-10T11:00:00.000Z'),
        product: { titleI18n: { en: 'Old Title' }, slug: 'old-title' },
      };

      const rejectedRow = {
        ...pendingDraft,
        status: 'rejected',
        rejectionReason: 'Misleading branding',
        lastReviewNote: 'Please follow naming guidelines',
        reviewedBy: 'staff_acc_1',
        reviewedAt: new Date('2026-11-10T12:05:00.000Z'),
      };

      const txMock = {
        product: {
          update: vi.fn(),
        },
        productShadowDraft: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue(rejectedRow),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      };

      const service = makeService(prismaMock);
      const result = await service.reviewDraft(
        'draft-1',
        staffActor,
        {
          action: 'reject',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          rejectionReason: 'Misleading branding',
          reviewNote: 'Please follow naming guidelines',
        },
        meta,
      );

      expect(result.status).toBe('rejected');
      expect(txMock.product.update).not.toHaveBeenCalled();
      expect(txMock.catalogOutbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: 'catalog.draft_rejected',
          }),
        }),
      );
    });

    it('partially approves draft: applies approved fields and leaves remaining fields pending', async () => {
      const pendingDraft = {
        id: 'draft-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          titleI18n: { en: 'Acceptable Title' },
          slug: 'disputed-slug',
        },
        changedFields: ['titleI18n', 'slug'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
        createdAt: new Date('2026-11-10T11:00:00.000Z'),
        product: { titleI18n: { en: 'Old Title' }, slug: 'old-title' },
      };

      const partiallyApprovedRow = {
        ...pendingDraft,
        status: 'pending_review',
        snapshot: { slug: 'disputed-slug' },
        changedFields: ['slug'],
        reviewedBy: 'staff_acc_1',
        reviewedAt: new Date('2026-11-10T12:05:00.000Z'),
        lastReviewNote: 'Slug rejected, title approved',
      };

      const txMock = {
        product: {
          update: vi.fn().mockResolvedValue({}),
        },
        productShadowDraft: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue(partiallyApprovedRow),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      };

      const service = makeService(prismaMock);
      const result = await service.reviewDraft(
        'draft-1',
        staffActor,
        {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: ['titleI18n'],
          rejectedFields: [],
          reviewNote: 'Slug rejected, title approved',
        },
        meta,
      );

      expect(result.status).toBe('pending_review');
      expect(txMock.product.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'prod-1' },
          data: expect.objectContaining({
            titleI18n: { en: 'Acceptable Title' },
          }),
        }),
      );
      expect(txMock.catalogOutbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: 'catalog.draft_partially_approved',
          }),
        }),
      );
    });

    it('handles partial review where some fields are rejected and remaining fields stay pending without touching live entity', async () => {
      const pendingDraft = {
        id: 'draft-part-rej',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          titleI18n: { en: 'Acceptable Title' },
          slug: 'disputed-slug',
        },
        changedFields: ['titleI18n', 'slug'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
        createdAt: new Date('2026-11-10T11:00:00.000Z'),
        product: { titleI18n: { en: 'Old Title' }, slug: 'old-slug' },
      };

      const updatedRow = {
        ...pendingDraft,
        status: 'pending_review',
        snapshot: { titleI18n: { en: 'Acceptable Title' } },
        changedFields: ['titleI18n'],
        rejectionReason: 'unsubstantiated_slug',
        lastReviewNote: 'Slug rejected, title still pending',
        reviewedBy: 'staff_acc_1',
        reviewedAt: new Date('2026-11-10T12:05:00.000Z'),
      };

      const txMock = {
        productShadowDraft: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
          update: vi.fn().mockResolvedValue(updatedRow),
        },
        product: {
          findUnique: vi.fn().mockResolvedValue({ id: 'prod-1', titleI18n: { en: 'Old Title' } }),
          update: vi.fn(),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
        account: {
          findUnique: vi.fn().mockResolvedValue({ email: 'seller@example.com' }),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      };

      const mailQueueMock = {
        enqueue: vi.fn().mockResolvedValue(undefined),
      };

      const service = makeService(prismaMock, undefined, mailQueueMock);
      const result = await service.reviewDraft(
        'draft-part-rej',
        staffActor,
        {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: [],
          rejectedFields: ['slug'],
          rejectionReason: 'unsubstantiated_slug',
          reviewNote: 'Slug rejected, title still pending',
        },
        meta,
      );

      expect(result.status).toBe('pending_review');
      expect(result.rejectionReason).toBe('unsubstantiated_slug');
      expect(txMock.product.update).not.toHaveBeenCalled();
      expect(txMock.productShadowDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'pending_review',
            changedFields: ['titleI18n'],
            rejectionReason: 'unsubstantiated_slug',
            lastReviewNote: 'Slug rejected, title still pending',
          }),
        }),
      );
      expect(txMock.catalogOutbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: 'catalog.draft_partially_approved',
            payload: expect.objectContaining({
              reason: 'unsubstantiated_slug',
              note: 'Slug rejected, title still pending',
            }),
          }),
        }),
      );
      expect(mailQueueMock.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'seller@example.com',
          subject: 'Some proposed changes for Old Title require revision',
          text: expect.stringContaining('Pending fields: Title'),
        }),
      );
      expect(mailQueueMock.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          text: expect.stringContaining('Reason: unsubstantiated_slug'),
        }),
      );
    });

    it('clears rejectionReason to null on approved row and delivers rejection reason in notification email on mixed partial approval (1 approved, 1 rejected)', async () => {
      const pendingDraft = {
        id: 'draft-mixed',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          titleI18n: { en: 'Acceptable Title' },
          slug: 'disputed-slug',
          _baseline: {
            titleI18n: { en: 'Old Title' },
            slug: 'old-slug',
          },
        },
        changedFields: ['titleI18n', 'slug'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
        createdAt: new Date('2026-11-10T11:00:00.000Z'),
        product: { titleI18n: { en: 'Old Title' }, slug: 'old-slug' },
      };

      const updatedRow = {
        ...pendingDraft,
        status: 'approved',
        snapshot: {},
        changedFields: [],
        rejectionReason: null,
        lastReviewNote: 'Approved title, rejected slug',
        reviewedBy: 'staff_acc_1',
        reviewedAt: new Date('2026-11-10T12:05:00.000Z'),
      };

      const txMock = {
        productShadowDraft: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
          update: vi.fn().mockResolvedValue(updatedRow),
        },
        product: {
          findUnique: vi.fn().mockResolvedValue({ id: 'prod-1', titleI18n: { en: 'Old Title' } }),
          update: vi.fn().mockResolvedValue({}),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
        account: {
          findUnique: vi.fn().mockResolvedValue({ email: 'seller@example.com' }),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      };

      const mailQueueMock = {
        enqueue: vi.fn().mockResolvedValue(undefined),
      };

      const service = makeService(prismaMock, undefined, mailQueueMock);
      const result = await service.reviewDraft(
        'draft-mixed',
        staffActor,
        {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: ['titleI18n'],
          rejectedFields: ['slug'],
          rejectionReason: 'slug_already_taken_elsewhere',
          reviewNote: 'Approved title, rejected slug',
        },
        meta,
      );

      expect(result.status).toBe('approved');
      expect(result.rejectionReason).toBeNull();
      expect(txMock.product.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'prod-1' },
          data: expect.objectContaining({
            titleI18n: { en: 'Acceptable Title' },
          }),
        }),
      );
      expect(txMock.productShadowDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'approved',
            rejectionReason: null,
            lastReviewNote: 'Approved title, rejected slug',
          }),
        }),
      );
      expect(mailQueueMock.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'seller@example.com',
          subject: 'Catalog update partially approved: Old Title',
          text: expect.stringContaining('Reason: slug_already_taken_elsewhere'),
        }),
      );
    });

    it('transitions draft to rejected when all proposed fields are rejected in a partial review batch', async () => {
      const pendingDraft = {
        id: 'draft-all-rej',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          titleI18n: { en: 'Bad Title' },
          slug: 'bad-slug',
        },
        changedFields: ['titleI18n', 'slug'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
        createdAt: new Date('2026-11-10T11:00:00.000Z'),
        product: { titleI18n: { en: 'Old Title' }, slug: 'old-slug' },
      };

      const updatedRow = {
        ...pendingDraft,
        status: 'rejected',
        snapshot: {},
        changedFields: [],
        rejectionReason: 'violates_guidelines',
        lastReviewNote: 'Both fields rejected',
        reviewedBy: 'staff_acc_1',
        reviewedAt: new Date('2026-11-10T12:05:00.000Z'),
      };

      const txMock = {
        productShadowDraft: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
          update: vi.fn().mockResolvedValue(updatedRow),
        },
        product: {
          update: vi.fn(),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
        account: {
          findUnique: vi.fn().mockResolvedValue({ email: 'seller@example.com' }),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      };

      const mailQueueMock = {
        enqueue: vi.fn().mockResolvedValue(undefined),
      };

      const service = makeService(prismaMock, undefined, mailQueueMock);
      const result = await service.reviewDraft(
        'draft-all-rej',
        staffActor,
        {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: [],
          rejectedFields: ['titleI18n', 'slug'],
          rejectionReason: 'violates_guidelines',
          reviewNote: 'Both fields rejected',
        },
        meta,
      );

      expect(result.status).toBe('rejected');
      expect(txMock.product.update).not.toHaveBeenCalled();
      expect(txMock.productShadowDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'rejected',
            rejectionReason: 'violates_guidelines',
          }),
        }),
      );
      expect(txMock.catalogOutbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: 'catalog.draft_rejected',
          }),
        }),
      );
      expect(mailQueueMock.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'seller@example.com',
          subject: 'Catalog update declined: Old Title',
          text: expect.stringContaining('Reason: violates_guidelines'),
        }),
      );
    });

    it('partially approves draft with sub-path (titleI18n.en): resolves to titleI18n and applies correctly', async () => {
      const pendingDraft = {
        id: 'draft-sub',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          titleI18n: { en: 'Acceptable Title' },
          slug: 'disputed-slug',
        },
        changedFields: ['titleI18n', 'slug'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
        createdAt: new Date('2026-11-10T11:00:00.000Z'),
        product: { titleI18n: { en: 'Old Title' }, slug: 'old-title' },
      };

      const partiallyApprovedRow = {
        ...pendingDraft,
        status: 'pending_review',
        snapshot: { slug: 'disputed-slug' },
        changedFields: ['slug'],
        reviewedBy: 'staff_acc_1',
        reviewedAt: new Date('2026-11-10T12:05:00.000Z'),
        lastReviewNote: 'Approved title via subpath',
      };

      const txMock = {
        product: {
          update: vi.fn().mockResolvedValue({}),
        },
        productShadowDraft: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue(partiallyApprovedRow),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      };

      const service = makeService(prismaMock);
      const result = await service.reviewDraft(
        'draft-sub',
        staffActor,
        {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: ['titleI18n.en'],
          rejectedFields: [],
          reviewNote: 'Approved title via subpath',
        },
        meta,
      );

      expect(result.status).toBe('pending_review');
      expect(txMock.product.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'prod-1' },
          data: expect.objectContaining({
            titleI18n: { en: 'Acceptable Title' },
          }),
        }),
      );
    });

    it('approves offer shadow draft: updates live offer and recalculates buybox', async () => {
      const pendingDraft = {
        id: 'draft-offer-1',
        ownerType: 'offer',
        ownerId: 'offer-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          priceMinor: 12000n,
          condition: 'refurbished_good',
        },
        changedFields: ['priceMinor', 'condition'],
        proposedBy: 'seller_acc_1',
        proposedByType: 'seller',
        updatedAt: new Date('2026-11-10T12:00:00.000Z'),
        createdAt: new Date('2026-11-10T11:00:00.000Z'),
        product: { titleI18n: { en: 'Product Title' }, slug: 'prod-title' },
      };

      const approvedRow = {
        ...pendingDraft,
        status: 'approved',
        reviewedBy: 'staff_acc_1',
        reviewedAt: new Date('2026-11-10T12:05:00.000Z'),
      };

      const txMock = {
        offer: {
          update: vi.fn().mockResolvedValue({ id: 'offer-1', variantId: 'var-1' }),
          findUnique: vi.fn().mockResolvedValue(null),
          findMany: vi.fn().mockResolvedValue([]),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        productShadowDraft: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue(approvedRow),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
        $queryRaw: vi.fn().mockResolvedValue([]),
        $executeRaw: vi.fn().mockResolvedValue(1),
        variant: {
          findUnique: vi.fn().mockResolvedValue({ id: 'var-1', offers: [] }),
        },
        buybox: {
          upsert: vi.fn().mockResolvedValue({ computedAt: new Date() }),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(pendingDraft),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      };

      const service = makeService(prismaMock);
      const result = await service.reviewDraft(
        'draft-offer-1',
        staffActor,
        {
          action: 'approve',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
        },
        meta,
      );

      expect(result.status).toBe('approved');
      expect(txMock.offer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'offer-1' },
          data: expect.objectContaining({
            priceMinor: 12000n,
            condition: 'refurbished_good',
          }),
        }),
      );
      // Price history (plan/49 CM-T3): once before and once after the change.
      expect(txMock.offer.findUnique).toHaveBeenCalledTimes(2);
    });
  });

  describe('cancelPendingDraftsForProduct', () => {
    it('cancels all pending drafts and creates cancellation outbox events', async () => {
      const txMock = {
        productShadowDraft: {
          findMany: vi.fn().mockResolvedValue([{ id: 'd-1' }, { id: 'd-2' }]),
          updateMany: vi.fn().mockResolvedValue({ count: 2 }),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
      };

      const service = makeService({});
      const count = await service.cancelPendingDraftsForProduct(
        'prod-1',
        txMock as object as Parameters<ShadowDraftService['cancelPendingDraftsForProduct']>[1],
        'Product was archived',
      );

      expect(count).toBe(2);
      expect(txMock.productShadowDraft.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { productId: 'prod-1', status: 'pending_review' },
          data: expect.objectContaining({
            status: 'cancelled',
            lastReviewNote: 'Product was archived',
          }),
        }),
      );
      expect(txMock.catalogOutbox.create).toHaveBeenCalledTimes(2);
    });
  });

  describe('spec deep-merge & baseline freshness checks (Issues #3 & #14)', () => {
    it('deep-merges spec sub-keys in existingPending branch instead of replacing spec wholesale', async () => {
      const existingPending = {
        id: 'draft-spec-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          spec: { material: 'Cotton', weight: '200g' },
          _baseline: { spec: { material: 'Polyester', weight: '180g' } },
        },
        changedFields: ['spec'],
        product: { titleI18n: { en: 'Product Tee' }, slug: 'prod-tee' },
      };

      const prismaMock = {
        productShadowDraft: {
          findFirst: vi.fn().mockResolvedValue(existingPending),
          update: vi.fn().mockImplementation(({ data }) => ({
            ...existingPending,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
        },
      };

      const service = makeService(prismaMock);
      const result = await service.upsertShadowDraft({
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        proposedChanges: {
          spec: { weight: '220g', care: 'Machine wash' },
        },
        changedFields: ['spec'],
        actor: sellerActor,
        baseValues: { spec: { weight: '180g', care: 'Dry clean' } },
      });

      expect(prismaMock.productShadowDraft.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            snapshot: {
              spec: { material: 'Cotton', weight: '220g', care: 'Machine wash' },
              _baseline: {
                spec: { material: 'Polyester', weight: '180g', care: 'Dry clean' },
              },
            },
          }),
        }),
      );
      // toDto strips _baseline from client response
      expect(result.snapshot).toEqual({
        spec: { material: 'Cotton', weight: '220g', care: 'Machine wash' },
      });
      expect(result.snapshot).not.toHaveProperty('_baseline');
    });

    it('rejects approval with 409 LIVE_ENTITY_DRIFTED when live product was modified concurrently', async () => {
      const draftRow = {
        id: 'draft-drift-1',
        ownerType: 'product',
        ownerId: 'prod-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          titleI18n: { en: 'Draft Proposed Title' },
          _baseline: { titleI18n: { en: 'Original Baseline Title' } },
        },
        changedFields: ['titleI18n'],
        proposedBy: 'seller-1',
        proposedByType: 'seller',
        createdAt: new Date('2026-11-10T10:00:00Z'),
        updatedAt: new Date('2026-11-10T10:00:00Z'),
        product: { titleI18n: { en: 'Intervening Modified Title' }, slug: 'prod-tee' },
      };

      const txMock = {
        productShadowDraft: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        product: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'prod-1',
            titleI18n: { en: 'Intervening Modified Title' }, // Live drifted from baseline!
          }),
          update: vi.fn(),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(draftRow),
        },
        $transaction: vi
          .fn()
          .mockImplementation((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      };

      const service = makeService(prismaMock);
      await expect(
        service.reviewDraft(
          'draft-drift-1',
          staffActor,
          { action: 'approve', expectedUpdatedAt: '2026-11-10T10:00:00.000Z' },
          meta,
        ),
      ).rejects.toThrow('Product title was modified concurrently in the live catalog');
    });

    it('rejects approval with 409 LIVE_ENTITY_DRIFTED when live offer price was modified concurrently', async () => {
      const draftRow = {
        id: 'draft-drift-offer',
        ownerType: 'offer',
        ownerId: 'offer-1',
        productId: 'prod-1',
        status: 'pending_review',
        snapshot: {
          priceMinor: 6600,
          _baseline: { priceMinor: 3300 },
        },
        changedFields: ['priceMinor'],
        proposedBy: 'seller-1',
        proposedByType: 'seller',
        createdAt: new Date('2026-11-10T10:00:00Z'),
        updatedAt: new Date('2026-11-10T10:00:00Z'),
        product: { titleI18n: { en: 'Tee' }, slug: 'tee' },
      };

      const txMock = {
        productShadowDraft: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        offer: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'offer-1',
            priceMinor: 4000n, // Intervening live edit to $40, drifted from $33!
          }),
          update: vi.fn(),
        },
      };

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(draftRow),
        },
        $transaction: vi
          .fn()
          .mockImplementation((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      };

      const service = makeService(prismaMock);
      await expect(
        service.reviewDraft(
          'draft-drift-offer',
          staffActor,
          { action: 'approve', expectedUpdatedAt: '2026-11-10T10:00:00.000Z' },
          meta,
        ),
      ).rejects.toThrow('Offer price was modified concurrently in the live catalog');
    });
  });

  describe('humanizeFieldLabel', () => {
    it('humanizes raw field keys to user-facing labels', () => {
      expect(humanizeFieldLabel('brandId')).toBe('Brand');
      expect(humanizeFieldLabel('titleI18n')).toBe('Title');
      expect(humanizeFieldLabel('titleI18n.en')).toBe('Title');
      expect(humanizeFieldLabel('slug')).toBe('Slug');
      expect(humanizeFieldLabel('categoryId')).toBe('Category');
      expect(humanizeFieldLabel('descriptionI18n')).toBe('Description');
      expect(humanizeFieldLabel('basePriceMinor')).toBe('Base Price');
      expect(humanizeFieldLabel('priceMinor')).toBe('Price');
      expect(humanizeFieldLabel('condition')).toBe('Condition');
      expect(humanizeFieldLabel('spec.material')).toBe('Specification (material)');
      expect(humanizeFieldLabel('unknownField')).toBe('unknownField');
    });
  });

  describe('getDiff', () => {
    it('resolves brandId and categoryId in one batched query per type with deleted flags and no raw UUID fallbacks (RV-85)', async () => {
      const liveBrandId = '01a1bf04-5f91-7511-ac2f-6ebb67b1fc7f';
      const deletedBrandId = '01a1bf02-4934-72f3-9604-5ecf82459840';
      const missingBrandId = '01a1bf99-9999-9999-9999-999999999999';
      const liveCatId = '01a1bf05-1111-7511-ac2f-6ebb67b1fc7f';
      const missingCatId = '01a1bf88-8888-8888-8888-888888888888';

      const draftRow = {
        id: 'draft-brand-diff',
        ownerType: 'product',
        ownerId: 'prod-brand-1',
        productId: 'prod-brand-1',
        product: { titleI18n: { en: 'Running Shoe' }, slug: 'running-shoe' },
        status: 'pending_review',
        snapshot: {
          brandId: deletedBrandId,
          categoryId: missingCatId,
        },
        changedFields: ['brandId', 'categoryId'],
        proposedBy: 'seller-1',
        createdAt: new Date('2026-11-10T10:00:00.000Z'),
        updatedAt: new Date('2026-11-10T10:00:00.000Z'),
      };

      const liveProduct = {
        id: 'prod-brand-1',
        brandId: liveBrandId,
        brand: { id: liveBrandId, name: 'Nike', deletedAt: null },
        categoryId: liveCatId,
        category: {
          id: liveCatId,
          nameI18n: { en: 'Running' },
          slug: 'running',
          deletedAt: new Date('2026-11-01T00:00:00.000Z'),
        },
        titleI18n: { en: 'Running Shoe' },
        slug: 'running-shoe',
      };

      const brandFindMany = vi
        .fn()
        .mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in
            .filter((id) => id === deletedBrandId)
            .map((id) => ({
              id,
              name: 'Old Adidas',
              deletedAt: new Date('2026-11-02T00:00:00.000Z'),
            })),
        );
      const categoryFindMany = vi.fn().mockResolvedValue([]);

      const prismaMock = {
        productShadowDraft: {
          findUnique: vi.fn().mockResolvedValue(draftRow),
        },
        product: {
          findUnique: vi.fn().mockResolvedValue(liveProduct),
        },
        brand: { findMany: brandFindMany },
        category: { findMany: categoryFindMany },
      };

      const service = makeService(prismaMock);
      const res = await service.getDiff('draft-brand-diff');

      expect(brandFindMany).toHaveBeenCalledTimes(1);
      expect(categoryFindMany).toHaveBeenCalledTimes(1);
      expect(res.diffs).toHaveLength(2);
      expect(res.diffs[0]).toEqual(
        expect.objectContaining({
          fieldPath: 'brandId',
          labelKey: 'products.reviewQueue.fields.brand',
          liveValue: 'Nike',
          liveValueDeleted: false,
          proposedValue: 'Old Adidas',
          proposedValueDeleted: true,
          tier: 3,
        }),
      );
      expect(res.diffs[1]).toEqual(
        expect.objectContaining({
          fieldPath: 'categoryId',
          labelKey: 'products.reviewQueue.fields.category',
          liveValue: 'Running',
          liveValueDeleted: true,
          proposedValue: null,
          proposedValueDeleted: true,
          tier: 3,
        }),
      );

      // Missing brand must return null + proposedValueDeleted: true, never the raw UUID.
      draftRow.snapshot.brandId = missingBrandId;
      const resFallback = await service.getDiff('draft-brand-diff');
      expect(resFallback.diffs[0]).toEqual(
        expect.objectContaining({
          fieldPath: 'brandId',
          proposedValue: null,
          proposedValueDeleted: true,
        }),
      );
    });
  });
});
