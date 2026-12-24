import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import type { ShopPolicyFields } from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ShopPolicyService, loadStorefrontShopPolicies } from './shop-policy.service.js';

/** Writes sellers and policies: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');

const BASE: ShopPolicyFields = {
  handlingDays: 2,
  warrantyKind: 'months',
  warrantyMonths: 12,
  returnNote: 'Please keep the box.',
  ownText: 'We pack every order by hand.',
};

const codeOf = (e: unknown) => (e instanceof AppError ? `${e.status} ${e.code}` : String(e));

/** plan/53 SD2: versioned shop policies (SD-T18..SD-T20). */
describe.skipIf(!scratch)('ShopPolicyService (integration, plan/53 SD2)', () => {
  let prisma: PrismaClient;
  let svc: ShopPolicyService;
  const accounts: string[] = [];
  const sellers: string[] = [];
  const staff: Actor = { accountId: randomUUID(), plane: 'staff', grants: [] };
  const meta = {};

  beforeAll(async () => {
    prisma = getPrismaClient();
    svc = new ShopPolicyService(prisma as PrismaService, new AuditService(prisma as PrismaService));
    accounts.push(staff.accountId);
    await prisma.account.create({
      data: { id: staff.accountId, email: `staff-${staff.accountId}@sd2.test`, plane: 'staff' },
    });
  });

  afterAll(async () => {
    await prisma.seller.deleteMany({ where: { id: { in: sellers } } });
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: { in: accounts } } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
  });

  const newSeller = async (status: 'approved' | 'in_review' = 'approved') => {
    const accountId = randomUUID();
    accounts.push(accountId);
    await prisma.account.create({
      data: { id: accountId, email: `s-${accountId}@sd2.test`, plane: 'marketplace' },
    });
    const s = await prisma.seller.create({
      data: { accountId, legalName: 'SD2 shop', country: 'US', status },
    });
    sellers.push(s.id);
    const actor: Actor = { accountId, plane: 'marketplace', grants: [] };
    return { sellerId: s.id, actor };
  };

  it('first save is version 1; a stale or repeated version is 409; no-op writes nothing', async () => {
    const { sellerId, actor } = await newSeller();
    expect(await svc.ownSellerId(actor)).toBe(sellerId);
    expect(await svc.get(sellerId)).toBeNull();

    const v1 = await svc.save(sellerId, { policy: BASE, expectedVersion: 0 }, actor, meta);
    expect(v1).toMatchObject({ version: 1, handlingDays: 2, warrantyMonths: 12, textHidden: null });

    // Another tab still thinks there is no policy.
    await expect(
      svc.save(sellerId, { policy: BASE, expectedVersion: 0 }, actor, meta),
    ).rejects.toSatisfy((e) => codeOf(e) === '409 SHOP_POLICY_STALE');

    // Same fields again: no new version.
    const same = await svc.save(sellerId, { policy: BASE, expectedVersion: 1 }, actor, meta);
    expect(same.version).toBe(1);

    const v2 = await svc.save(
      sellerId,
      {
        policy: { ...BASE, warrantyKind: 'manufacturer', warrantyMonths: null },
        expectedVersion: 1,
      },
      actor,
      meta,
    );
    expect(v2).toMatchObject({ version: 2, warrantyKind: 'manufacturer', warrantyMonths: null });
    expect(await prisma.shopPolicy.count({ where: { sellerId } })).toBe(2);
    expect(
      await prisma.auditEvent.count({
        where: { targetId: sellerId, action: 'seller.policy_updated' },
      }),
    ).toBe(2);
  });

  it('contact details in the text are refused (422) and nothing is written', async () => {
    const { sellerId, actor } = await newSeller();
    await expect(
      svc.save(
        sellerId,
        { policy: { ...BASE, ownText: 'Write to shop@example.com for deals' }, expectedVersion: 0 },
        actor,
        meta,
      ),
    ).rejects.toSatisfy((e) => {
      if (!(e instanceof AppError) || e.code !== 'CONTACT_DETAILS_NOT_ALLOWED') return false;
      return e.fields?.[0]?.field === 'policy.ownText';
    });
    expect(await prisma.shopPolicy.count({ where: { sellerId } })).toBe(0);
  });

  it('a seller who is not approved cannot manage policies', async () => {
    const { actor } = await newSeller('in_review');
    await expect(svc.ownSellerId(actor)).rejects.toSatisfy(
      (e) => codeOf(e) === '403 SELLER_NOT_APPROVED',
    );
  });

  it('staff hide the text: buyers no longer get it; show again brings it back', async () => {
    const { sellerId, actor } = await newSeller();
    await svc.save(sellerId, { policy: BASE, expectedVersion: 0 }, actor, meta);

    const hidden = await svc.setTextHidden(
      sellerId,
      { reason: 'Off-platform offer', expectedVersion: 1 },
      true,
      staff,
      meta,
    );
    expect(hidden.textHidden?.reason).toBe('Off-platform offer');
    // The seller still sees the own text on the form.
    expect(hidden.ownText).toBe(BASE.ownText);
    let pub = (await loadStorefrontShopPolicies(prisma, [sellerId])).get(sellerId);
    expect(pub).toMatchObject({ handlingDays: 2, returnNote: null, ownText: null });

    // Stale version from an old window.
    await expect(
      svc.setTextHidden(sellerId, { expectedVersion: 2 }, false, staff, meta),
    ).rejects.toSatisfy((e) => codeOf(e) === '409 SHOP_POLICY_STALE');

    await svc.setTextHidden(sellerId, { expectedVersion: 1 }, false, staff, meta);
    pub = (await loadStorefrontShopPolicies(prisma, [sellerId])).get(sellerId);
    expect(pub?.ownText).toBe(BASE.ownText);

    const actions = (
      await prisma.auditEvent.findMany({
        where: { targetId: sellerId, actorAccountId: staff.accountId },
        orderBy: { createdAt: 'asc' },
        select: { action: true },
      })
    ).map((r) => r.action);
    expect(actions).toEqual(['seller.policy_text_hidden', 'seller.policy_text_shown']);
  });

  it('buyers get only the latest version of each seller', async () => {
    const a = await newSeller();
    const b = await newSeller();
    await svc.save(a.sellerId, { policy: BASE, expectedVersion: 0 }, a.actor, meta);
    await svc.save(
      a.sellerId,
      { policy: { ...BASE, handlingDays: 4 }, expectedVersion: 1 },
      a.actor,
      meta,
    );
    const map = await loadStorefrontShopPolicies(prisma, [a.sellerId, b.sellerId]);
    expect(map.get(a.sellerId)?.handlingDays).toBe(4);
    expect(map.has(b.sellerId)).toBe(false);
  });
});
