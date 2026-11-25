/**
 * Demo identity — a couple of extra staff and buyers so screens that list
 * accounts aren't empty. Passwords are the obvious dev ones; harmless because
 * this never runs in production (see `resolveProfile`).
 */
import { Role } from '@shopnetic/auth';
import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';
import { upsertAccount } from '../factories.js';

export async function seedDemoIdentity(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  // the project owner's own login — always seeded as SUPER_ADMIN so a
  // `db:reset` never leaves it locked out. Dev-only password, easy to
  // remember on purpose.
  await upsertAccount(prisma, ctx, {
    email: 'shoaibhaque7@gmail.com',
    plane: 'staff',
    password: '12345678',
    roles: [Role.SUPER_ADMIN],
  });
  await upsertAccount(prisma, ctx, {
    email: 'admin@shopnetic.test',
    plane: 'staff',
    password: '12345678',
    roles: [Role.ADMIN],
  });
  await upsertAccount(prisma, ctx, {
    email: 'service@shopnetic.test',
    plane: 'staff',
    password: '12345678',
    roles: [Role.SERVICE_ADMIN],
  });
  // Two, so "someone else took it" can be tried (plan/42 section 13, 2.1).
  for (const email of ['delivery@shopnetic.test', 'delivery2@shopnetic.test']) {
    await upsertAccount(prisma, ctx, {
      email,
      plane: 'staff',
      password: '12345678',
      roles: [Role.DELIVERY_STAFF],
    });
  }
  await upsertAccount(prisma, ctx, {
    email: 'buyer@shopnetic.test',
    plane: 'marketplace',
    password: '12345678',
    roles: [Role.BUYER],
  });

  const buyerAccountId = ctx.account.get('buyer@shopnetic.test');
  if (buyerAccountId) {
    const defaultAddr = await prisma.address.findFirst({
      where: { accountId: buyerAccountId, isDefault: true, deletedAt: null },
    });
    if (!defaultAddr) {
      await prisma.address.create({
        data: {
          accountId: buyerAccountId,
          fullName: 'Jane Buyer',
          line1: '123 Market St',
          line2: 'Apt 4B',
          city: 'San Francisco',
          state: 'CA',
          postalCode: '94105',
          phone: '+14155552671',
          country: 'US',
          isDefault: true,
        },
      });
    }

    const secondaryAddr = await prisma.address.findFirst({
      where: { accountId: buyerAccountId, isDefault: false, deletedAt: null },
    });
    if (!secondaryAddr) {
      await prisma.address.create({
        data: {
          accountId: buyerAccountId,
          fullName: 'Jane Buyer',
          line1: '456 Tech Parkway',
          line2: null,
          city: 'Seattle',
          state: 'WA',
          postalCode: '98101',
          phone: '+12065551982',
          country: 'US',
          isDefault: false,
        },
      });
    }
  }
  await upsertAccount(prisma, ctx, {
    email: 'seller@shopnetic.test',
    plane: 'marketplace',
    password: '12345678',
    roles: [Role.SELLER],
  });

  log.info({ accounts: ctx.account.size }, 'demo identity seeded');
}
