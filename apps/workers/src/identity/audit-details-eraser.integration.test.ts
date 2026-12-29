import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { anonymizedEmail } from '@shopnetic/contracts';
import { AUDIT_DETAILS_ERASED, eraseOldAuditDetails } from './audit-details-eraser.js';

/** Rewrites audit rows: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');

describe.skipIf(!scratch)('Audit details of erased buyers (integration, RV-31)', () => {
  const prisma = getPrismaClient();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const now = new Date('2027-12-29T01:00:00Z');
  const address = (line1: string) => ({
    id: randomUUID(),
    fullName: 'Anna Smith',
    line1,
    line2: null,
    city: 'Austin',
    state: 'TX',
    postalCode: '78701',
    phone: '+15125550100',
    country: 'US',
  });

  const emailOf = (id: string) => `anna-${id}@test.local`;

  /** A buyer with a sign-up row and address rows, erased on `erasedAt`. */
  async function erasedBuyer(erasedAt: string | null) {
    const id = randomUUID();
    const email = emailOf(id);
    await prisma.account.create({
      data: {
        id,
        email: erasedAt ? anonymizedEmail(id) : email,
        plane: 'marketplace',
        ...(erasedAt ? { status: 'anonymized', buyerStatus: 'anonymized' } : {}),
      },
    });
    const own = { actorAccountId: id, ip: '10.1.2.3', createdAt: new Date('2026-01-05T10:00:00Z') };
    const targetId = randomUUID();
    await prisma.auditEvent.createMany({
      data: [
        {
          ...own,
          action: 'identity.account_registered',
          targetType: 'account',
          targetId: id,
          after: { email: email.replace('anna', 'Anna'), plane: 'marketplace' },
        },
        {
          ...own,
          action: 'identity.address_updated',
          targetType: 'address',
          targetId,
          before: address('1 Old Road'),
          after: address('2 New Road'),
        },
        {
          ...own,
          action: 'identity.address_deleted',
          targetType: 'address',
          targetId,
          before: address('2 New Road'),
        },
        ...(erasedAt
          ? [
              {
                action: 'buyer.anonymized',
                targetType: 'buyer',
                targetId: id,
                after: { buyerStatus: 'anonymized' },
                reason: 'asked by the buyer',
                createdAt: new Date(erasedAt),
              },
            ]
          : []),
      ],
    });
    return id;
  }
  const rowsOf = (id: string) =>
    prisma.auditEvent.findMany({
      where: { OR: [{ actorAccountId: id }, { targetId: id }] },
      orderBy: { id: 'asc' },
    });

  it('erases only the personal values after 12 months, once; 11 months and other buyers stay', async () => {
    const old = await erasedBuyer('2026-12-28T00:45:00Z');
    const recent = await erasedBuyer('2027-01-29T00:45:00Z');
    const active = await erasedBuyer(null);
    const before = {
      old: await rowsOf(old),
      recent: await rowsOf(recent),
      active: await rowsOf(active),
    };

    const first = await eraseOldAuditDetails({ prisma, logger, now });
    expect(first.failed).toBe(0);
    expect(first.buyers).toBeGreaterThanOrEqual(1);

    const after = await rowsOf(old);
    const kept = after.filter((r) => r.action !== AUDIT_DETAILS_ERASED);
    expect(JSON.stringify(kept)).not.toMatch(/Anna|Road|78701|555|anna-|10\.1/);
    // Who, what, when and the row ids are as they were; the IP address is gone.
    const frame = (rows: typeof after) =>
      rows.map(({ before: _b, after: _a, ip: _ip, ...rest }) => ({ ...rest }));
    expect(kept.every((r) => r.ip === null)).toBe(true);
    expect(frame(kept)).toEqual(frame(before.old));
    expect(kept.find((r) => r.action === 'identity.address_updated')?.after).toMatchObject({
      fullName: 'erased',
      line1: 'erased',
      line2: null,
      postalCode: 'erased',
      phone: 'erased',
      city: 'Austin',
      state: 'TX',
      country: 'US',
    });
    expect(after.filter((r) => r.action === AUDIT_DETAILS_ERASED)).toMatchObject([
      { targetId: old, actorAccountId: null, after: { rows: 3, failedSignIns: 0, ipAddresses: 3 } },
    ]);

    expect(await rowsOf(recent)).toEqual(before.recent);
    expect(await rowsOf(active)).toEqual(before.active);

    // Safe to run twice.
    expect(await eraseOldAuditDetails({ prisma, logger, now })).toEqual({
      buyers: 0,
      rows: 0,
      failed: 0,
    });
    expect(await rowsOf(old)).toEqual(after);
  });

  // Buyers marked as done before these two were added do not exist: the first is due in 12 months.
  it('erases the typed email and the IP address of failed sign-ins, only of this buyer', async () => {
    const erasedAt = '2026-12-20T00:45:00Z';
    const id = await erasedBuyer(erasedAt);
    const other = await erasedBuyer(null);
    const recent = await erasedBuyer('2027-02-01T00:45:00Z');
    const staff = randomUUID();
    await prisma.account.create({
      data: { id: staff, email: `staff-${staff}@test.local`, plane: 'staff' },
    });
    const at = (iso: string) => new Date(iso);
    const failed = { action: 'identity.login_failed', targetType: 'email', ip: '10.1.2.3' };
    const row = (data: { targetId: string; actorAccountId: string | null; createdAt: Date }) =>
      prisma.auditEvent.create({ data: { ...failed, ...data } });
    const email = emailOf(id);
    const gone = [
      await row({ targetId: email, actorAccountId: id, createdAt: at('2026-03-01T00:00:00Z') }),
      // Tried before the account existed.
      await row({ targetId: email, actorAccountId: null, createdAt: at('2026-01-01T00:00:00Z') }),
    ];
    const stay = [
      // Somebody else has the address now.
      await row({ targetId: email, actorAccountId: null, createdAt: at('2026-12-21T00:00:00Z') }),
      await row({ targetId: email, actorAccountId: other, createdAt: at('2026-03-01T00:00:00Z') }),
      await row({
        targetId: emailOf(other),
        actorAccountId: null,
        createdAt: at('2026-03-01T00:00:00Z'),
      }),
      await row({
        targetId: emailOf(recent),
        actorAccountId: recent,
        createdAt: at('2026-03-01T00:00:00Z'),
      }),
      // Staff acted on this buyer.
      await prisma.auditEvent.create({
        data: {
          action: 'buyer.suspended',
          targetType: 'buyer',
          targetId: id,
          actorAccountId: staff,
          ip: '10.9.9.9',
          createdAt: at('2026-04-01T00:00:00Z'),
        },
      }),
    ];
    const read = (rows: { id: string }[]) =>
      prisma.auditEvent.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        orderBy: { id: 'asc' },
      });
    const stayBefore = await read(stay);

    expect((await eraseOldAuditDetails({ prisma, logger, now })).failed).toBe(0);

    for (const [i, r] of (await read(gone)).entries()) {
      expect(r).toEqual({ ...gone[i], targetId: 'erased', ip: null });
    }
    expect(await read(stay)).toEqual(stayBefore);
    expect(
      await prisma.auditEvent.findFirst({ where: { targetId: id, action: AUDIT_DETAILS_ERASED } }),
    ).toMatchObject({ after: { rows: 3, failedSignIns: 2, ipAddresses: 3 } });
  });

  it('also on the staff sign-in page, unless a staff account has or had that address', async () => {
    const erasedAt = '2026-12-20T00:45:00Z';
    const buyers = {
      buyer: await erasedBuyer(erasedAt),
      nowStaff: await erasedBuyer(erasedAt),
      onceStaff: await erasedBuyer(erasedAt),
    };
    const staff = await prisma.account.create({
      data: { email: emailOf(buyers.nowStaff), plane: 'staff' },
    });
    const role = await prisma.role.findFirstOrThrow();
    await prisma.staffInvite.create({
      data: {
        email: emailOf(buyers.onceStaff),
        roleId: role.id,
        invitedByAccountId: staff.id,
        tokenHash: randomUUID(),
        expiresAt: new Date('2025-01-02T00:00:00Z'),
        acceptedAt: new Date('2025-01-01T00:00:00Z'),
      },
    });
    const attempt = (id: string, createdAt: string, actorAccountId: string | null = null) =>
      prisma.auditEvent.create({
        data: {
          action: 'identity.staff_login_failed',
          targetType: 'email',
          targetId: emailOf(id),
          actorAccountId,
          ip: '10.1.2.3',
          createdAt: new Date(createdAt),
        },
      });
    const gone = await attempt(buyers.buyer, '2026-03-01T00:00:00Z');
    const stay = [
      await attempt(buyers.buyer, '2026-12-21T00:00:00Z'),
      await attempt(buyers.buyer, '2026-03-01T00:00:00Z', staff.id),
      await attempt(buyers.nowStaff, '2026-03-01T00:00:00Z'),
      await attempt(buyers.onceStaff, '2026-03-01T00:00:00Z'),
    ];

    expect((await eraseOldAuditDetails({ prisma, logger, now })).failed).toBe(0);

    const read = (id: string) => prisma.auditEvent.findUnique({ where: { id } });
    expect(await read(gone.id)).toEqual({ ...gone, targetId: 'erased', ip: null });
    for (const row of stay) expect(await read(row.id)).toEqual(row);
  });

  it('two runs at the same moment write one audit row', async () => {
    const id = await erasedBuyer('2026-12-01T00:45:00Z');
    await Promise.all([1, 2].map(() => eraseOldAuditDetails({ prisma, logger, now })));
    expect(
      await prisma.auditEvent.count({ where: { targetId: id, action: AUDIT_DETAILS_ERASED } }),
    ).toBe(1);
  });
});
