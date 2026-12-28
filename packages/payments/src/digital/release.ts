import { accessEndsAt } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { Prisma } from '@shopnetic/db';
import type { LedgerTx } from '../ledger/ledger.js';
import { assertNotHeld } from '../operations/order-hold.js';
import { syncOrderStatus } from '../operations/parcel.js';

/**
 * plan/51 DG-T11: gives the buyer what a digital part sold, in the transaction that books its
 * charge (card capture or wallet-only paid moment). One access row per unit: a file runs for a year
 * (downloads per file are counted on first use), a key has no end and points at the key sold to the
 * line. The part goes straight to `delivered` (DG-T3); no box, no "delivered" email.
 * Writes `digital.released` once. Calling it again, or for a physical or cancelled part, does
 * nothing and returns `false`.
 */
export async function releaseDigitalPart(
  tx: LedgerTx,
  subOrderId: string,
  now: Date = new Date(),
): Promise<boolean> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${subOrderId}::uuid FOR UPDATE`,
  );
  const part = await tx.subOrder.findUnique({
    where: { id: subOrderId },
    select: {
      id: true,
      orderId: true,
      sellerId: true,
      kind: true,
      status: true,
      confirmedAt: true,
      order: { select: { accountId: true } },
      lines: { select: { id: true, qty: true, productId: true }, orderBy: { id: 'asc' } },
    },
  });
  if (!part || part.kind !== 'digital') return false;
  if (part.status !== 'pending' && part.status !== 'confirmed') return false;
  const lineIds = part.lines.map((l) => l.id);
  if ((await tx.digitalAccess.count({ where: { orderLineId: { in: lineIds } } })) > 0) return false;
  await assertNotHeld(tx, part.orderId);

  const products = await tx.product.findMany({
    where: { id: { in: part.lines.map((l) => l.productId) } },
    select: { id: true, kind: true },
  });
  const kindOf = new Map(products.map((p) => [p.id, p.kind]));
  const keys = await tx.licenseKey.findMany({
    where: { orderLineId: { in: lineIds }, status: 'sold' },
    select: { id: true, orderLineId: true },
    orderBy: { id: 'asc' },
  });

  for (const line of part.lines) {
    const kind = kindOf.get(line.productId);
    if (kind !== 'digital_file' && kind !== 'digital_key') continue;
    const lineKeys = keys.filter((k) => k.orderLineId === line.id);
    for (let unitNo = 1; unitNo <= line.qty; unitNo++) {
      const keyId = kind === 'digital_key' ? (lineKeys[unitNo - 1]?.id ?? null) : null;
      if (kind === 'digital_key' && keyId === null) {
        throw new Error(`Line ${line.id} has fewer sold keys than units`);
      }
      const access = await tx.digitalAccess.create({
        data: {
          orderLineId: line.id,
          unitNo,
          kind: kind === 'digital_key' ? 'key' : 'file',
          buyerAccountId: part.order.accountId,
          licenseKeyId: keyId,
          releasedAt: now,
          endsAt: kind === 'digital_file' ? accessEndsAt(now) : null,
        },
      });
      await tx.digitalAccessEvent.create({
        data: { accessId: access.id, kind: 'released', actorType: 'system' },
      });
    }
  }

  await tx.subOrder.update({
    where: { id: subOrderId },
    data: {
      status: 'delivered',
      confirmedAt: part.confirmedAt ?? now,
      deliveredAt: now,
    },
  });
  await syncOrderStatus(tx, part.orderId);
  const payload = {
    orderId: part.orderId,
    subOrderId,
    sellerId: part.sellerId,
    buyerAccountId: part.order.accountId,
  };
  await tx.orderEvent.create({
    data: {
      orderId: part.orderId,
      subOrderId,
      type: 'digital_released',
      payload: {},
      actorType: 'system',
      actorAccountId: null,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'sub_order',
      aggregateId: subOrderId,
      eventType: DomainEvent.DIGITAL_RELEASED,
      payload,
    },
  });
  return true;
}

/**
 * Keys sold to the lines of a part that is cancelled before its release go back to free
 * (plan/51 DG-T12). A key that was released (has an access row) never goes back here.
 */
export async function returnSoldKeys(tx: LedgerTx, subOrderId: string): Promise<number> {
  const lines = await tx.orderLine.findMany({ where: { subOrderId }, select: { id: true } });
  if (lines.length === 0) return 0;
  const { count } = await tx.licenseKey.updateMany({
    where: {
      orderLineId: { in: lines.map((l) => l.id) },
      status: 'sold',
      access: { is: null },
    },
    data: { status: 'free', orderLineId: null, soldAt: null, heldSessionId: null, heldUntil: null },
  });
  return count;
}
