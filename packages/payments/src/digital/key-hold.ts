import type { Prisma } from '@shopnetic/db';

/**
 * plan/51 DG-T8: licence keys are the stock of a key offer. A checkout hold takes free key rows with
 * the same expiry as the stock hold; placement sells them; release and the sweeper free them.
 * Files are always available (DG-T8), so only key offers are counted here.
 */

/** How many units a digital file offer can sell at once: always available (DG-T8). */
export const DIGITAL_FILE_AVAILABLE = 999;

/** Enough of a client to run one raw update (a transaction, or the workers' client). */
interface RawExecutor {
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
}

/** Free keys per key offer (held and sold keys are not available). */
export async function freeKeyCounts(
  db: Pick<Prisma.TransactionClient, 'licenseKey'>,
  offerIds: readonly string[],
): Promise<Map<string, number>> {
  if (offerIds.length === 0) return new Map();
  const rows = await db.licenseKey.groupBy({
    by: ['offerId'],
    where: { offerId: { in: [...offerIds] }, status: 'free' },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.offerId, r._count._all]));
}

/**
 * Takes up to `qty` free keys of the offer for this session, oldest first. Returns how many it
 * took; fewer than `qty` means the offer has run out (the caller refuses the hold and rolls back).
 * The rows are locked, so two checkouts never take the same key (B5).
 */
export async function holdLicenseKeys(
  tx: Prisma.TransactionClient,
  input: { sessionId: string; offerId: string; qty: number; until: Date },
): Promise<number> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "digital"."license_key"
    SET "status" = 'held',
        "held_session_id" = ${input.sessionId}::uuid,
        "held_until" = ${input.until},
        "updated_at" = NOW()
    WHERE "id" IN (
      SELECT "id" FROM "digital"."license_key"
      WHERE "offer_id" = ${input.offerId}::uuid AND "status" = 'free'
      ORDER BY "created_at", "id"
      LIMIT ${input.qty}
      FOR UPDATE
    )
    RETURNING "id"`;
  return rows.length;
}

/** Frees every key this session holds (rehold, abandon, failed placement). Returns the count. */
export async function releaseHeldKeys(tx: RawExecutor, sessionId: string): Promise<number> {
  return tx.$executeRaw`
    UPDATE "digital"."license_key"
    SET "status" = 'free', "held_session_id" = NULL, "held_until" = NULL, "updated_at" = NOW()
    WHERE "held_session_id" = ${sessionId}::uuid AND "status" = 'held'`;
}

/** Frees keys whose hold has run out (the checkout hold sweeper). Returns the count. */
export async function releaseExpiredKeys(tx: RawExecutor, now: Date): Promise<number> {
  return tx.$executeRaw`
    UPDATE "digital"."license_key"
    SET "status" = 'free', "held_session_id" = NULL, "held_until" = NULL, "updated_at" = NOW()
    WHERE "status" = 'held' AND "held_until" < ${now}`;
}

/**
 * Placement: the session's live held keys of this offer become sold to the order line. Returns how
 * many; fewer than `qty` means the hold ran out (the caller answers HOLD_EXPIRED).
 */
export async function sellHeldKeys(
  tx: Prisma.TransactionClient,
  input: { sessionId: string; offerId: string; qty: number; orderLineId: string; now: Date },
): Promise<number> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "digital"."license_key"
    SET "status" = 'sold',
        "order_line_id" = ${input.orderLineId}::uuid,
        "sold_at" = ${input.now},
        "held_session_id" = NULL,
        "held_until" = NULL,
        "updated_at" = NOW()
    WHERE "id" IN (
      SELECT "id" FROM "digital"."license_key"
      WHERE "held_session_id" = ${input.sessionId}::uuid
        AND "offer_id" = ${input.offerId}::uuid
        AND "status" = 'held'
        AND "held_until" > ${input.now}
      ORDER BY "created_at", "id"
      LIMIT ${input.qty}
      FOR UPDATE
    )
    RETURNING "id"`;
  return rows.length;
}

/**
 * What a buyer can take of each digital offer right now: free keys for a key offer, always for a
 * file offer. Offers that are not digital are left out (their stock rows count).
 */
export async function digitalAvailable(
  db: Pick<Prisma.TransactionClient, 'licenseKey' | 'offer' | 'variant'>,
  offerIds: readonly string[],
): Promise<Map<string, number>> {
  const kinds = await digitalKinds(db, offerIds);
  const keyOffers = [...kinds].filter(([, k]) => k === 'digital_key').map(([id]) => id);
  const free = await freeKeyCounts(db, keyOffers);
  return new Map(
    [...kinds].map(([id, k]) => [
      id,
      k === 'digital_key' ? (free.get(id) ?? 0) : DIGITAL_FILE_AVAILABLE,
    ]),
  );
}

/** The product kind of each digital offer; physical offers are left out. */
export async function digitalKinds(
  db: Pick<Prisma.TransactionClient, 'offer' | 'variant'>,
  offerIds: readonly string[],
): Promise<Map<string, 'digital_file' | 'digital_key'>> {
  if (offerIds.length === 0) return new Map();
  const offers = await db.offer.findMany({
    where: { id: { in: [...offerIds] } },
    select: { id: true, variantId: true },
  });
  const variants = await db.variant.findMany({
    where: { id: { in: offers.map((o) => o.variantId) }, product: { kind: { not: 'physical' } } },
    select: { id: true, product: { select: { kind: true } } },
  });
  const kindOf = new Map(variants.map((v) => [v.id, v.product.kind]));
  const out = new Map<string, 'digital_file' | 'digital_key'>();
  for (const o of offers) {
    const k = kindOf.get(o.variantId);
    if (k === 'digital_file' || k === 'digital_key') out.set(o.id, k);
  }
  return out;
}
