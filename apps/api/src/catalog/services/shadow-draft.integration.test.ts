import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AuditService } from '../../audit/audit.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { SensitivityClassificationService } from './sensitivity-classification.service.js';
import { ShadowDraftService } from './shadow-draft.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('ShadowDraftService (integration)', () => {
  const tag = randomUUID().slice(0, 8);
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
  let prisma: PrismaClient;
  let service: ShadowDraftService;
  let categoryId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const db = prisma as PrismaService;
    service = new ShadowDraftService(
      db,
      new AuditService(db),
      new SensitivityClassificationService(),
    );
    await prisma.account.create({
      data: {
        id: staff.accountId,
        email: `draft-${tag}@shopnetic.test`,
        plane: 'staff',
        status: 'active',
      },
    });
    const category = await prisma.category.create({
      data: { slug: `draft-${tag}`, nameI18n: { en: `Draft ${tag}` }, brandRequirement: 'none' },
    });
    categoryId = category.id;
  });

  afterAll(async () => {
    await prisma.productShadowDraft.deleteMany({ where: { product: { categoryId } } });
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.$disconnect();
  });

  it('approve and reject at the same moment: one wins, and the product agrees with it', async () => {
    // Several rounds, because the winner is up to chance.
    for (let round = 0; round < 6; round++) {
      const product = await prisma.product.create({
        data: {
          slug: `draft-${tag}-${round}`,
          categoryId,
          titleI18n: { en: 'Old title' },
          status: 'active',
        },
      });
      const draft = await prisma.productShadowDraft.create({
        data: {
          ownerType: 'product',
          ownerId: product.id,
          productId: product.id,
          snapshot: { titleI18n: { en: 'New title' } },
          changedFields: ['titleI18n'],
          proposedBy: staff.accountId,
          proposedByType: 'staff',
        },
      });
      const review = (action: 'approve' | 'reject') =>
        service.reviewDraft(
          draft.id,
          staff,
          {
            action,
            expectedUpdatedAt: draft.updatedAt.toISOString(),
            ...(action === 'reject' ? { rejectionReason: 'wrong_title' } : {}),
          },
          {},
        );

      const both = await Promise.allSettled([review('approve'), review('reject')]);
      expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(both.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } });

      const [after, live] = await Promise.all([
        prisma.productShadowDraft.findUniqueOrThrow({ where: { id: draft.id } }),
        prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
      ]);
      expect(live.titleI18n).toEqual({
        en: after.status === 'approved' ? 'New title' : 'Old title',
      });
    }
  });
});
