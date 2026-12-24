import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, hideSellerOffersForHealthCase, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { StorageService } from '../storage/storage.service.js';
import { SellerHealthCaseService } from './seller-health-case.service.js';
import { SellerHealthService } from './seller-health.service.js';
import { SellerService } from './seller.service.js';

/** Writes sellers, offers and cases: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');
const PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);

/** plan/53 SD1: appeals (SD-D9, SD-P4) and staff case actions (SD-P10). */
describe.skipIf(!scratch)('SellerHealthCaseService (integration, plan/53 SD1)', () => {
  let prisma: PrismaClient;
  let svc: SellerHealthCaseService;
  const files = new Map<string, { size: number; head: Uint8Array }>();
  const accounts: string[] = [];
  const sellers: string[] = [];
  let variantId = '';
  let staff: Actor;
  const meta = {};

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);
    const storage = {
      fileSize: async (key: string) => files.get(key)?.size ?? null,
      readHeaderBytes: async (key: string) => files.get(key)?.head ?? null,
      createUploadUrl: async () => ({ uploadUrl: 'u', fileKey: 'k', publicUrl: '' }),
      createViewUrl: async (key: string) => `view:${key}`,
    } as object as StorageService;
    const sellerService = new SellerService(pr, audit);
    svc = new SellerHealthCaseService(
      pr,
      audit,
      storage,
      new SellerHealthService(pr),
      sellerService,
    );
    const v = await prisma.variant.findFirst({ where: { deletedAt: null }, select: { id: true } });
    if (!v) throw new Error('scratch DB needs a variant (run the seed)');
    variantId = v.id;
    const staffId = randomUUID();
    accounts.push(staffId);
    await prisma.account.create({
      data: { id: staffId, email: `staff-${staffId}@sd1.test`, plane: 'staff' },
    });
    staff = {
      accountId: staffId,
      plane: 'staff',
      grants: [
        {
          role: 'ADMIN',
          scopeType: 'global',
          scopeId: null,
          permissions: [
            Permission.SELLER_APPROVE,
            Permission.SELLER_HEALTH_READ,
            Permission.SELLER_HEALTH_MANAGE,
          ],
        },
      ],
    };
  });

  afterAll(async () => {
    await prisma.sellerOutbox.deleteMany({ where: { aggregateId: { in: sellers } } });
    const offerIds = (
      await prisma.offer.findMany({ where: { sellerId: { in: sellers } }, select: { id: true } })
    ).map((o) => o.id);
    await prisma.inventoryOutbox.deleteMany({ where: { aggregateId: { in: offerIds } } });
    await prisma.offer.deleteMany({ where: { sellerId: { in: sellers } } });
    await prisma.grant.deleteMany({ where: { scopeId: { in: sellers } } });
    await prisma.seller.deleteMany({ where: { id: { in: sellers } } });
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: { in: accounts } } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
  });

  /** Approved seller with one active offer and an open case at `status` with the offer hidden. */
  const sellerWithCase = async (status: 'offers_hidden' | 'suggested' | 'warning') => {
    const accountId = randomUUID();
    accounts.push(accountId);
    await prisma.account.create({
      data: { id: accountId, email: `s-${accountId}@sd1.test`, plane: 'marketplace' },
    });
    const s = await prisma.seller.create({
      data: { accountId, legalName: 'SD1 api shop', country: 'US', status: 'approved' },
    });
    sellers.push(s.id);
    await prisma.offer.create({
      data: { sellerId: s.id, variantId, priceMinor: 1000n, currency: 'USD' },
    });
    const c = await prisma.sellerHealthCase.create({
      data: {
        sellerId: s.id,
        status,
        metrics: ['odr'],
        openedAt: new Date(),
        hiddenAt: status === 'warning' ? null : new Date(),
      },
    });
    if (status !== 'warning') {
      await prisma.$transaction((tx) => hideSellerOffersForHealthCase(tx, c.id, s.id));
    }
    const actor: Actor = { accountId, plane: 'marketplace', grants: [] };
    return { sellerId: s.id, caseId: c.id, actor };
  };

  const kinds = async (sellerId: string) =>
    (
      await prisma.sellerOutbox.findMany({
        where: { aggregateId: sellerId, eventType: 'seller.health_notice' },
        orderBy: { createdAt: 'asc' },
      })
    ).map((r) => (r.payload as { kind: string }).kind);

  it('hidden offers: one appeal per action; accepting brings the offers back', async () => {
    const { sellerId, caseId, actor } = await sellerWithCase('offers_hidden');
    let st = await svc.standing(sellerId);
    expect(st).toMatchObject({ appealable: 'offers_hidden', appeal: null });
    expect(st.case).toMatchObject({ step: 'offers_hidden', hiddenOfferCount: 1 });

    const key = `appeal/${sellerId}/proof.pdf`;
    files.set(key, { size: 2048, head: PDF });
    st = await svc.createAppeal(
      sellerId,
      {
        kind: 'offers_hidden',
        text: 'We fixed our carrier and shipped all late parcels.',
        files: [{ key, name: 'proof.pdf' }],
      },
      actor,
      meta,
    );
    expect(st.appealable).toBeNull();
    expect(st.appeal).toMatchObject({
      status: 'open',
      files: [{ name: 'proof.pdf', contentType: 'application/pdf', size: 2048 }],
    });

    await expect(
      svc.createAppeal(
        sellerId,
        { kind: 'offers_hidden', text: 'A second appeal for the same action.', files: [] },
        actor,
        meta,
      ),
    ).rejects.toMatchObject({ code: 'SELLER_APPEAL_ALREADY_SENT' });

    const appeal = await prisma.sellerAppeal.findFirstOrThrow({ where: { sellerId } });
    await expect(
      svc.decideAppeal(
        appeal.id,
        {
          decision: 'accept',
          note: 'Thanks, looks good.',
          expectedUpdatedAt: new Date(0).toISOString(),
        },
        staff,
        meta,
      ),
    ).rejects.toBeInstanceOf(AppError);
    const row = await svc.decideAppeal(
      appeal.id,
      {
        decision: 'accept',
        note: 'Thanks, looks good.',
        expectedUpdatedAt: appeal.updatedAt.toISOString(),
      },
      staff,
      meta,
    );
    expect(row.status).toBe('accepted');
    const c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: caseId } });
    expect(c).toMatchObject({ status: 'closed', closeReason: 'appeal_accepted' });
    expect((await prisma.offer.findFirstOrThrow({ where: { sellerId } })).status).toBe('active');
    expect(await kinds(sellerId)).toEqual(['appeal_accepted']);
    // The answered appeal stays visible; nothing more to appeal.
    st = await svc.standing(sellerId);
    expect(st).toMatchObject({ case: null, appealable: null, appeal: { status: 'accepted' } });
  });

  it('refuses a file that is too big or not a PDF, JPG or PNG, and a key of another seller', async () => {
    const { sellerId, actor } = await sellerWithCase('offers_hidden');
    const big = `appeal/${sellerId}/big.pdf`;
    files.set(big, { size: 11 * 1024 * 1024, head: PDF });
    const exe = `appeal/${sellerId}/x.png`;
    files.set(exe, { size: 10, head: Uint8Array.from([0x4d, 0x5a, 0, 0]) });
    const text = 'Please look again at our late shipments.';
    for (const key of [big, exe, `appeal/${randomUUID()}/a.pdf`]) {
      await expect(
        svc.createAppeal(
          sellerId,
          { kind: 'offers_hidden', text, files: [{ key, name: 'f' }] },
          actor,
          meta,
        ),
      ).rejects.toMatchObject({ code: 'SELLER_APPEAL_FILE_INVALID' });
    }
    // A warning cannot be appealed.
    const w = await sellerWithCase('warning');
    await expect(
      svc.createAppeal(w.sellerId, { kind: 'offers_hidden', text, files: [] }, w.actor, meta),
    ).rejects.toMatchObject({ code: 'SELLER_APPEAL_NOT_ALLOWED' });
  });

  it('queue: keep watching, then suspend; a suspension appeal accepted reinstates and restores', async () => {
    const { sellerId, caseId, actor } = await sellerWithCase('suggested');
    let c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: caseId } });
    await expect(
      svc.caseAction(
        caseId,
        {
          action: 'keep_watching',
          reason: 'Give them two more weeks',
          expectedUpdatedAt: new Date(0).toISOString(),
        },
        staff,
        meta,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    let d = await svc.caseAction(
      caseId,
      {
        action: 'keep_watching',
        reason: 'Give them two more weeks',
        expectedUpdatedAt: c.updatedAt.toISOString(),
      },
      staff,
      meta,
    );
    expect(d.case?.status).toBe('offers_hidden');
    expect(d.canManage).toBe(true);

    c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: caseId } });
    d = await svc.caseAction(
      caseId,
      {
        action: 'suspend',
        reason: 'Still too many late parcels',
        expectedUpdatedAt: c.updatedAt.toISOString(),
      },
      staff,
      meta,
    );
    expect(d.case?.status).toBe('suspended');
    const s = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(s.status).toBe('suspended');
    expect(s.suspendedAt).not.toBeNull();

    const st = await svc.standing(sellerId);
    expect(st).toMatchObject({ appealable: 'suspension', case: { step: 'suspended' } });
    await svc.createAppeal(
      sellerId,
      { kind: 'suspension', text: 'We hired more staff to pack orders.', files: [] },
      actor,
      meta,
    );
    const appeal = await prisma.sellerAppeal.findFirstOrThrow({
      where: { sellerId, kind: 'suspension' },
    });
    await svc.decideAppeal(
      appeal.id,
      {
        decision: 'accept',
        note: 'Reinstated, keep it up.',
        expectedUpdatedAt: appeal.updatedAt.toISOString(),
      },
      staff,
      meta,
    );
    expect((await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } })).status).toBe(
      'approved',
    );
    c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: caseId } });
    expect(c).toMatchObject({ status: 'closed', closeReason: 'reinstated' });
    expect((await prisma.offer.findFirstOrThrow({ where: { sellerId } })).status).toBe('active');
  });

  it('restore closes the case; the list counts it', async () => {
    const { sellerId, caseId } = await sellerWithCase('offers_hidden');
    let list = await svc.list({ tab: 'offers_hidden', sort: 'odr', limit: 100 });
    expect(list.rows.some((r) => r.sellerId === sellerId)).toBe(true);
    expect(list.counts.offers_hidden).toBeGreaterThan(0);
    const c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: caseId } });
    await svc.caseAction(
      caseId,
      {
        action: 'restore',
        reason: 'Counted parcels were not their fault',
        expectedUpdatedAt: c.updatedAt.toISOString(),
      },
      staff,
      meta,
    );
    expect((await prisma.offer.findFirstOrThrow({ where: { sellerId } })).status).toBe('active');
    expect(await kinds(sellerId)).toEqual(['offers_restored']);
    list = await svc.list({ tab: 'offers_hidden', sort: 'odr', limit: 100 });
    expect(list.rows.some((r) => r.sellerId === sellerId)).toBe(false);
  });
});
