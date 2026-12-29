import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { PrismaClient } from '@shopnetic/db';
import { upsertReconciliationIssue } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { ReconciliationService } from './reconciliation.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('ReconciliationService (S5-fix H1 integration)', () => {
  let prisma: PrismaClient;
  let service: ReconciliationService;
  let adminAccountId: string;
  let actor: Actor;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();

    const adminEmail = `recon-h1-${randomUUID()}@shopnetic.test`;
    const account = await prisma.account.create({
      data: {
        email: adminEmail,
        plane: 'staff',
        status: 'active',
      },
    });
    adminAccountId = account.id;
    actor = {
      accountId: adminAccountId,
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

    const audit = new AuditService(prisma as never);
    service = new ReconciliationService(prisma as never, audit);
  });

  it('pages on through the open issues when the last one shown was resolved', async () => {
    const day = new Date('2001-03-04T00:00:00.000Z');
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const issue = await prisma.reconciliationIssue.create({
        data: {
          kind: 'amount_mismatch',
          providerRef: `re_h1_page_${Date.now()}_${i}`,
          currency: 'USD',
          day,
          detectedAt: new Date(day.getTime() + i * 60_000),
        },
      });
      ids.unshift(issue.id);
    }
    const query = { status: 'open', day: '2001-03-04', limit: 1 } as const;
    const first = await service.list(query);
    expect(first.items[0]?.id).toBe(ids[0]);
    await prisma.reconciliationIssue.update({
      where: { id: ids[0] ?? '' },
      data: { resolvedAt: new Date() },
    });
    const second = await service.list({ ...query, cursor: first.nextCursor ?? undefined });
    expect(second.items[0]?.id).toBe(ids[1]);
  });

  afterAll(async () => {
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: adminAccountId } });
    await prisma.reconciliationIssue.deleteMany({
      where: { providerRef: { startsWith: 're_h1_' } },
    });
    await prisma.account.delete({ where: { id: adminAccountId } }).catch(() => {});
    await prisma.$disconnect();
  });

  async function insertRawIssue(providerRef: string): Promise<string> {
    const dayDate = new Date('2026-12-02T00:00:00.000Z');
    await upsertReconciliationIssue(
      prisma,
      {
        kind: 'missing_here',
        providerRef,
        ourRef: null,
        expectedMinor: null,
        actualMinor: 1250n,
        currency: 'USD',
      },
      dayDate,
    );
    const row = await prisma.reconciliationIssue.findFirstOrThrow({
      where: { kind: 'missing_here', providerRef, ourRef: null },
      select: { id: true },
    });
    return row.id;
  }

  it('resolves a raw-inserted issue (including sub-ms updated_at), writes one audit row, rejects second resolve with 409, and serializes parallel resolves', async () => {
    const ref1 = `re_h1_${randomUUID()}`;
    const id1 = await insertRawIssue(ref1);

    const view1 = await service.getById(id1);
    const resolved = await service.resolve(
      id1,
      { note: 'Verified in Stripe dashboard', expectedUpdatedAt: view1.updatedAt },
      actor,
      { correlationId: randomUUID() },
    );
    expect(resolved.resolvedAt).not.toBeNull();
    expect(resolved.resolvedByAccountId).toBe(adminAccountId);
    expect(resolved.note).toBe('Verified in Stripe dashboard');

    // Also verify a row with sub-millisecond updated_at (e.g. .507896) resolves cleanly
    const refMicro = `re_h1_${randomUUID()}`;
    const microRows = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "payment"."reconciliation_issue" (
        "kind", "provider_ref", "our_ref", "expected_minor", "actual_minor", "currency", "day", "updated_at"
      )
      VALUES (
        'missing_here'::"payment"."ReconciliationIssueKind",
        ${refMicro}, NULL, NULL, ${1250n}, 'USD',
        ${new Date('2026-12-02T00:00:00.000Z')}::date,
        '2026-12-03T10:47:23.507896Z'::timestamptz
      )
      RETURNING "id"
    `;
    const idMicro = microRows[0]!.id;
    const viewMicro = await service.getById(idMicro);
    const resolvedMicro = await service.resolve(
      idMicro,
      { note: 'Resolved sub-ms row', expectedUpdatedAt: viewMicro.updatedAt },
      actor,
      { correlationId: randomUUID() },
    );
    expect(resolvedMicro.resolvedAt).not.toBeNull();

    const auditRows = await prisma.auditEvent.findMany({
      where: {
        action: 'payment.reconciliation_resolved',
        targetType: 'reconciliation_issue',
        targetId: id1,
      },
    });
    expect(auditRows).toHaveLength(1);

    // Second resolve -> 409 conflict
    await expect(
      service.resolve(
        id1,
        { note: 'Second attempt', expectedUpdatedAt: resolved.updatedAt },
        actor,
        { correlationId: randomUUID() },
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Two parallel resolves on a fresh raw-inserted issue -> one succeeds, one fails with 409
    const ref2 = `re_h1_${randomUUID()}`;
    const id2 = await insertRawIssue(ref2);
    const view2 = await service.getById(id2);

    const [rA, rB] = await Promise.allSettled([
      service.resolve(id2, { note: 'Parallel A', expectedUpdatedAt: view2.updatedAt }, actor, {
        correlationId: randomUUID(),
      }),
      service.resolve(id2, { note: 'Parallel B', expectedUpdatedAt: view2.updatedAt }, actor, {
        correlationId: randomUUID(),
      }),
    ]);

    const fulfilled = [rA, rB].filter((r) => r.status === 'fulfilled');
    const rejected = [rA, rB].filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(AppError);
    expect((rejected[0]?.reason as AppError).status).toBe(409);
  });
});
