import { searchJobId, type OutboxReceiptColumn } from '@shopnetic/db';
import type { DomainEventJob, OutboxSourceSchema, SearchIndexJob } from '@shopnetic/events';
export interface OutboxRelayLogger {
  info(msg: string): void;
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(msg: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(msg: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
  debug?(msg: string): void;
  debug?(obj: Record<string, unknown>, msg?: string): void;
}

export const OUTBOX_SCHEMAS: readonly OutboxSourceSchema[] = [
  'catalog',
  'inventory',
  'seller',
  'identity',
  'cart',
  'orders',
  'review',
] as const;

export interface RawOutboxRow {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: unknown;
  headers: unknown | null;
  created_at: Date;
}

export interface OutboxTransactionClient {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

export interface OutboxDbClient {
  $transaction<T>(fn: (tx: OutboxTransactionClient) => Promise<T>): Promise<T>;
}

export interface OutboxJob<T> {
  name: string;
  data: T;
  opts?: {
    jobId?: string;
    removeOnComplete?: boolean | number;
    removeOnFail?: boolean;
    attempts?: number;
    backoff?: { type: 'exponential' | 'fixed'; delay: number };
  };
}

export interface DomainEventQueue {
  addBulk(jobs: OutboxJob<DomainEventJob>[]): Promise<unknown>;
}

export interface SearchIndexQueue {
  addBulk(jobs: OutboxJob<SearchIndexJob>[]): Promise<unknown>;
}

export interface OutboxRelayOptions {
  enabled?: boolean;
  pollIntervalMs?: number;
  activePollIntervalMs?: number;
  idlePollIntervalMs?: number;
  batchSize?: number;
  startAt?: Date | string | undefined;
  searchIndexQueue?: SearchIndexQueue | undefined;
  /** How long a job may wait before its row is sent again (default 30 minutes). */
  resendAfterMs?: number;
}

/**
 * RV-151. Longer than all retries of a job together (about 4 minutes). A job that is still in
 * Redis, waiting or failed for good, keeps its id, so sending the row again adds nothing.
 */
const RESEND_AFTER_MS = 30 * 60_000;
const RESEND_CHECK_MS = 5 * 60_000;
/** After a day the relay stops trying and logs the rows. */
const RESEND_GIVE_UP_MS = 24 * 60 * 60_000;

const SEARCH_SCHEMAS: readonly OutboxSourceSchema[] = ['catalog', 'inventory', 'seller'];

export interface PollResult {
  totalDispatched: number;
  bySchema: Record<OutboxSourceSchema, number>;
}

/**
 * Catalog and inventory outbox events that change a search document, by the names the API really writes
 * (`writeCatalogOutbox` / `writeInventoryOutbox`, e.g. `offer.created`, `product.updated`, `stock.updated`).
 * A category's name, address, colour and place are part of every document below it, so those changes rewrite
 * the whole branch; the same holds for the name and address of a brand. Option-type and value-set events are not
 * mapped here.
 */
const SEARCH_EVENT_PREFIXES = [
  'product.',
  'variant.',
  'media.',
  'offer.',
  'stock.',
  'catalog.draft_',
] as const;

/** `category.updated` fields that a search document shows. */
const CATEGORY_SEARCH_FIELDS = ['slug', 'nameI18n', 'colorToken'];

function changesCategoryInSearch(eventType: string, payload: Record<string, unknown>): boolean {
  if (eventType === 'category.moved') return true;
  return (
    eventType === 'category.updated' &&
    Array.isArray(payload.fields) &&
    payload.fields.some((f) => CATEGORY_SEARCH_FIELDS.includes(f))
  );
}

/** `brand.updated` fields that a search document shows. */
const BRAND_SEARCH_FIELDS = ['slug', 'name'];

/** The brand whose products must be written again, or null. */
function brandChangedInSearch(
  row: Pick<RawOutboxRow, 'aggregate_id' | 'event_type'>,
  payload: Record<string, unknown>,
): string | null {
  // The products already belong to the brand that stays.
  if (row.event_type === 'brand.merged') {
    return typeof payload.intoBrandId === 'string' ? payload.intoBrandId : null;
  }
  const isShown =
    row.event_type === 'brand.updated' &&
    Array.isArray(payload.fields) &&
    payload.fields.some((f) => BRAND_SEARCH_FIELDS.includes(f));
  return isShown ? row.aggregate_id : null;
}

/**
 * Maps one catalog/inventory outbox row to a search-index job, or null when the event does not touch a
 * search document. Product, offer and stock jobs are an `upsert`: the indexer rebuilds the variant/product document and drops it
 * when the product, variant or its last live offer is gone, so a deleted offer never removes a variant that
 * other sellers still sell.
 */
export function toSearchIndexJob(
  row: Pick<RawOutboxRow, 'aggregate_type' | 'aggregate_id' | 'event_type'>,
  payload: Record<string, unknown>,
  timestamp: string,
): SearchIndexJob | null {
  if (row.aggregate_type === 'category') {
    if (!changesCategoryInSearch(row.event_type, payload)) return null;
    return {
      action: 'reindex_category',
      categoryId: row.aggregate_id,
      sourceEvent: row.event_type,
      timestamp,
    };
  }
  if (row.aggregate_type === 'brand') {
    const brandId = brandChangedInSearch(row, payload);
    if (!brandId) return null;
    return { action: 'reindex_brand', brandId, sourceEvent: row.event_type, timestamp };
  }
  if (!SEARCH_EVENT_PREFIXES.some((p) => row.event_type.startsWith(p))) return null;

  const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
  let productId = row.aggregate_type === 'product' ? row.aggregate_id : str(payload.productId);
  let variantId = row.aggregate_type === 'variant' ? row.aggregate_id : str(payload.variantId);
  const offerId = row.aggregate_type === 'offer' ? row.aggregate_id : str(payload.offerId);

  if (row.aggregate_type === 'media_asset') {
    if (payload.ownerType === 'product') productId = str(payload.ownerId) ?? productId;
    if (payload.ownerType === 'variant') variantId = str(payload.ownerId) ?? variantId;
  }

  if (!productId && !variantId && !offerId) return null;
  return {
    action: 'upsert',
    productId,
    variantId,
    ...(offerId && !variantId ? { offerId } : {}),
    sourceEvent: row.event_type,
    timestamp,
  };
}

function parseJsonObject(val: unknown): Record<string, unknown> {
  if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function parseJsonHeaders(val: unknown): Record<string, unknown> | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/** About 4 minutes of tries, so a restart of the search engine costs nothing (RV-146). */
export const SEARCH_JOB_RETRY = {
  attempts: 8,
  backoff: { type: 'exponential' as const, delay: 2000 },
};

function toDomainEventJob(
  schema: OutboxSourceSchema,
  row: RawOutboxRow,
): OutboxJob<DomainEventJob> {
  return {
    name: row.event_type,
    data: {
      id: row.id,
      sourceSchema: schema,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      eventType: row.event_type,
      payload: parseJsonObject(row.payload),
      headers: parseJsonHeaders(row.headers),
      createdAt: new Date(row.created_at).toISOString(),
    },
    opts: {
      jobId: `${schema}_${row.id}`,
      removeOnComplete: true,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    },
  };
}

/** The search job of a row, or null when the event changes nothing in search. */
function toSearchJob(
  schema: OutboxSourceSchema,
  row: RawOutboxRow,
): OutboxJob<SearchIndexJob> | null {
  if (!SEARCH_SCHEMAS.includes(schema)) return null;
  const timestamp = new Date(row.created_at).toISOString();
  let data: SearchIndexJob | null;
  if (schema === 'seller') {
    const isSearchEvent =
      row.event_type === 'seller.status_changed' || row.event_type === 'seller.created';
    data = isSearchEvent
      ? {
          action: 'reindex_seller',
          sellerId: row.aggregate_id,
          sourceEvent: row.event_type,
          timestamp,
        }
      : null;
  } else {
    data = toSearchIndexJob(row, parseJsonObject(row.payload), timestamp);
  }
  if (!data) return null;
  return {
    name: row.event_type,
    data,
    opts: {
      jobId: searchJobId(schema, row.id),
      removeOnComplete: true,
      // Not kept: the row still knows it, so the next round can try again after an outage.
      removeOnFail: true,
      ...SEARCH_JOB_RETRY,
    },
  };
}

const isJob = <T>(job: OutboxJob<T> | null): job is OutboxJob<T> => job !== null;

/**
 * Project-wide Outbox Relay (plan/31 Section 4).
 * Periodically polls transactional outbox tables in all bounded contexts
 * (`OUTBOX_SCHEMAS`) using `FOR UPDATE SKIP LOCKED`, pushes jobs into BullMQ
 * `QueueName.DOMAIN_EVENTS`, and marks them published. The job clears `queued_at` when it is done.
 */
export class OutboxRelay {
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private isTickInProgress = false;

  readonly enabled: boolean;
  readonly activePollIntervalMs: number;
  readonly idlePollIntervalMs: number;
  readonly batchSize: number;
  readonly startAtDate: Date | null;
  readonly searchIndexQueue?: SearchIndexQueue | undefined;
  private readonly resendAfterMs: number;
  private nextResendAt = 0;

  constructor(
    private readonly db: OutboxDbClient,
    private readonly queue: DomainEventQueue,
    private readonly logger: OutboxRelayLogger,
    options: OutboxRelayOptions = {},
  ) {
    this.enabled = options.enabled ?? true;
    this.activePollIntervalMs = options.activePollIntervalMs ?? options.pollIntervalMs ?? 500;
    this.idlePollIntervalMs =
      options.idlePollIntervalMs ?? (options.pollIntervalMs ? options.pollIntervalMs * 2 : 2000);
    this.batchSize = options.batchSize ?? 50;
    this.searchIndexQueue = options.searchIndexQueue;
    this.resendAfterMs = options.resendAfterMs ?? RESEND_AFTER_MS;

    if (options.startAt) {
      const d = typeof options.startAt === 'string' ? new Date(options.startAt) : options.startAt;
      this.startAtDate = isNaN(d.getTime()) ? null : d;
    } else {
      this.startAtDate = null;
    }
  }

  start(): void {
    if (!this.enabled) {
      this.logger.info('Outbox relay is disabled by configuration');
      return;
    }
    if (this.running) return;
    this.running = true;
    this.nextResendAt = Date.now() + 60_000;
    this.logger.info(
      {
        activeIntervalMs: this.activePollIntervalMs,
        idleIntervalMs: this.idlePollIntervalMs,
        batchSize: this.batchSize,
        startAt: this.startAtDate?.toISOString() ?? null,
      },
      'Outbox relay started (adaptive cadence)',
    );
    this.scheduleNextTick(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.isTickInProgress) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    this.logger.info('Outbox relay stopped');
  }

  private scheduleNextTick(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(async () => {
      this.timer = null;
      if (!this.running) return;
      await this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    if (this.isTickInProgress) return;
    this.isTickInProgress = true;
    let nextDelay = this.idlePollIntervalMs;
    try {
      if (Date.now() >= this.nextResendAt) {
        this.nextResendAt = Date.now() + RESEND_CHECK_MS;
        await this.resendLost();
      }
      const { totalDispatched, bySchema } = await this.pollOnce();
      const maxSchemaCount = Math.max(...Object.values(bySchema));
      if (maxSchemaCount >= this.batchSize) {
        nextDelay = 0;
      } else if (totalDispatched > 0) {
        nextDelay = this.activePollIntervalMs;
      } else {
        nextDelay = this.idlePollIntervalMs;
      }
    } catch (err) {
      this.logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'Outbox relay tick unhandled error',
      );
      nextDelay = this.idlePollIntervalMs;
    } finally {
      this.isTickInProgress = false;
      if (this.running) {
        this.scheduleNextTick(nextDelay);
      }
    }
  }

  /**
   * Executes a single pass across all 4 outbox schemas.
   * Public for deterministic testing and manual triggers.
   */
  async pollOnce(): Promise<PollResult> {
    let totalDispatched = 0;
    const bySchema: Record<OutboxSourceSchema, number> = {
      catalog: 0,
      inventory: 0,
      seller: 0,
      identity: 0,
      cart: 0,
      orders: 0,
      review: 0,
    };

    for (const schema of OUTBOX_SCHEMAS) {
      try {
        const count = await this.pollSchema(schema);
        bySchema[schema] = count;
        totalDispatched += count;
      } catch (err) {
        this.logger.warn(
          {
            schema,
            err: err instanceof Error ? err.message : String(err),
          },
          'Outbox relay error polling schema',
        );
      }
    }

    if (totalDispatched > 0) {
      this.logger.info({ totalDispatched, bySchema }, 'Outbox relay published events batch');
    }

    return { totalDispatched, bySchema };
  }

  private async pollSchema(schema: OutboxSourceSchema): Promise<number> {
    return this.db.$transaction(async (tx) => {
      const query = this.startAtDate
        ? `SELECT id, aggregate_type, aggregate_id, event_type, payload, headers, created_at
           FROM "${schema}"."outbox"
           WHERE published_at IS NULL AND created_at >= $2
           ORDER BY created_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED`
        : `SELECT id, aggregate_type, aggregate_id, event_type, payload, headers, created_at
           FROM "${schema}"."outbox"
           WHERE published_at IS NULL
           ORDER BY created_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED`;

      const rows = this.startAtDate
        ? await tx.$queryRawUnsafe<RawOutboxRow[]>(query, this.batchSize, this.startAtDate)
        : await tx.$queryRawUnsafe<RawOutboxRow[]>(query, this.batchSize);

      if (!rows || rows.length === 0) {
        return 0;
      }

      await this.queue.addBulk(rows.map((row) => toDomainEventJob(schema, row)));
      const searchRowIds = await this.addSearchJobs(schema, rows);

      // The rows stay locked until here, so a job that is already done clears its time afterwards.
      const ids = rows.map((r) => r.id);
      await tx.$executeRawUnsafe(
        `UPDATE "${schema}"."outbox" SET published_at = NOW(), queued_at = NOW() WHERE id = ANY($1::uuid[])`,
        ids,
      );
      if (searchRowIds.length > 0) {
        await tx.$executeRawUnsafe(
          `UPDATE "${schema}"."outbox" SET search_queued_at = NOW() WHERE id = ANY($1::uuid[])`,
          searchRowIds,
        );
      }

      return rows.length;
    });
  }
  /** Adds the search jobs of these rows and returns the ids of the rows that have one. */
  private async addSearchJobs(schema: OutboxSourceSchema, rows: RawOutboxRow[]): Promise<string[]> {
    if (!this.searchIndexQueue) return [];
    const jobs = rows.map((row) => toSearchJob(schema, row));
    const found = jobs.filter(isJob);
    if (found.length > 0) await this.searchIndexQueue.addBulk(found);
    return rows.filter((_, i) => jobs[i]).map((row) => row.id);
  }

  /**
   * RV-151: sends rows again whose job never reported back, for example because Redis lost its data.
   * Public for deterministic testing.
   */
  async resendLost(): Promise<number> {
    let resent = 0;
    for (const schema of OUTBOX_SCHEMAS) {
      const columns: OutboxReceiptColumn[] = ['queued_at'];
      if (this.searchIndexQueue && SEARCH_SCHEMAS.includes(schema)) {
        columns.push('search_queued_at');
      }
      for (const column of columns) {
        try {
          resent += await this.resendLostOf(schema, column);
        } catch (err) {
          this.logger.warn(
            { schema, column, err: err instanceof Error ? err.message : String(err) },
            'Outbox relay could not send lost jobs again',
          );
        }
      }
    }
    return resent;
  }

  private async resendLostOf(
    schema: OutboxSourceSchema,
    column: OutboxReceiptColumn,
  ): Promise<number> {
    const now = Date.now();
    const givenUp = await this.db.$transaction((tx) =>
      tx.$queryRawUnsafe<{ id: string; event_type: string }[]>(
        `UPDATE "${schema}"."outbox" SET ${column} = NULL
         WHERE ${column} IS NOT NULL AND published_at < $1
         RETURNING id, event_type`,
        new Date(now - RESEND_GIVE_UP_MS),
      ),
    );
    if (givenUp.length > 0) {
      this.logger.error(
        {
          schema,
          column,
          count: givenUp.length,
          rows: givenUp.slice(0, 50).map((r) => `${r.event_type} ${r.id}`),
        },
        'Outbox jobs did not finish within a day; not sent again',
      );
    }

    const before = new Date(now - this.resendAfterMs);
    let total = 0;
    for (;;) {
      const count = await this.db.$transaction(async (tx) => {
        const rows = await tx.$queryRawUnsafe<RawOutboxRow[]>(
          `SELECT id, aggregate_type, aggregate_id, event_type, payload, headers, created_at
           FROM "${schema}"."outbox"
           WHERE ${column} < $2
           ORDER BY ${column} ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED`,
          this.batchSize,
          before,
        );
        if (rows.length === 0) return 0;
        if (column === 'queued_at') {
          await this.queue.addBulk(rows.map((row) => toDomainEventJob(schema, row)));
        } else {
          await this.addSearchJobs(schema, rows);
        }
        await tx.$executeRawUnsafe(
          `UPDATE "${schema}"."outbox" SET ${column} = NOW() WHERE id = ANY($1::uuid[])`,
          rows.map((r) => r.id),
        );
        return rows.length;
      });
      total += count;
      if (count < this.batchSize) break;
    }
    if (total > 0) {
      this.logger.warn(
        { schema, column, count: total },
        'Outbox jobs without an answer sent again',
      );
    }
    return total;
  }
}
