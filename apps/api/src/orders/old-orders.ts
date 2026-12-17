import { canTransition } from '@shopnetic/contracts';
import type { StockService } from '../inventory/stock.service.js';
import type { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { cancelLocked, lockSubOrder, type ChangeActor } from './sub-order-change.js';

const SYSTEM: ChangeActor = { type: 'system', accountId: null };

export interface OldParcel {
  id: string;
  orderNumber: string;
  status: string;
}

export interface OldOrdersResult {
  found: OldParcel[];
  cancelled: string[];
  /** Changed meanwhile or refused; a second run tries again. */
  skipped: { id: string; error: string }[];
}

/**
 * Open parcels of orders placed before the order lifecycle (plan/42 OL-D22): no saved commission,
 * so they can never be picked up. `apply`: cancel them (hold released, stock back, no emails).
 * `only`: limit to these sub-orders (tests).
 */
export async function cancelOldOrders(
  deps: { prisma: PrismaService; payments: PaymentOperationsService; stock: StockService },
  options: { apply: boolean; only?: string[] },
): Promise<OldOrdersResult> {
  const { prisma, payments, stock } = deps;
  const rows = await prisma.subOrder.findMany({
    where: {
      commissionMinor: null,
      status: { in: ['pending', 'confirmed', 'packed'] },
      ...(options.only ? { id: { in: options.only } } : {}),
    },
    select: { id: true, status: true, updatedAt: true, order: { select: { orderNumber: true } } },
    orderBy: { id: 'asc' },
  });
  const result: OldOrdersResult = {
    found: rows.map((r) => ({ id: r.id, orderNumber: r.order.orderNumber, status: r.status })),
    cancelled: [],
    skipped: [],
  };
  if (!options.apply) return result;
  for (const row of rows) {
    try {
      const call = await prisma.$transaction(async (tx) => {
        const sub = await lockSubOrder(
          tx,
          { id: row.id, commissionMinor: null },
          row.updatedAt.toISOString(),
        );
        const allowed = canTransition(sub.status, 'cancelled', 'system');
        if (!allowed.allowed) throw new Error(`${sub.status} cannot be cancelled`);
        return cancelLocked(
          tx,
          { payments, stock },
          sub,
          SYSTEM,
          { reason: 'other', note: null },
          {},
          { notify: false, staffOnly: { note: 'Placed before the order lifecycle' } },
        );
      });
      if (call) await payments.finishCancel(call, SYSTEM);
      result.cancelled.push(row.id);
    } catch (err: unknown) {
      result.skipped.push({ id: row.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return result;
}
