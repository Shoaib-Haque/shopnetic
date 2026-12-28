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

export interface DomainEventQueue {
  addBulk(
    jobs: Array<{
      name: string;
      data: DomainEventJob;
      opts?: {
        jobId?: string;
        removeOnComplete?: boolean | number;
        attempts?: number;
        backoff?: { type: 'exponential' | 'fixed'; delay: number };
      };
    }>,
  ): Promise<unknown>;
}

export interface SearchIndexQueue {
  addBulk(
    jobs: Array<{
      name: string;
      data: SearchIndexJob;
      opts?: {
        jobId?: string;
        removeOnComplete?: boolean | number;
        attempts?: number;
        backoff?: { type: 'exponential' | 'fixed'; delay: number };
      };
    }>,
  ): Promise<unknown>;
}

export interface OutboxRelayOptions {
  enabled?: boolean;
  pollIntervalMs?: number;
  activePollIntervalMs?: number;
  idlePollIntervalMs?: number;
  batchSize?: number;
  startAt?: Date | string | undefined;
  searchIndexQueue?: SearchIndexQueue | undefined;
}

export interface PollResult {
  totalDispatched: number;
  bySchema: Record<OutboxSourceSchema, number>;
}

/**
 * Catalog and inventory outbox events that change a search document, by the names the API really writes
 * (`writeCatalogOutbox` / `writeInventoryOutbox`, e.g. `offer.created`, `product.updated`, `stock.updated`).
 * A category's name, address, colour and place are part of every document below it, so those changes rewrite
 * the whole branch. Brand, option-type and value-set events are not mapped here.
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

/**
 * Project-wide Outbox Relay (plan/31 Section 4).
 * Periodically polls transactional outbox tables in all bounded contexts
 * (catalog, inventory, seller, identity) using `FOR UPDATE SKIP LOCKED`,
 * pushes jobs into BullMQ `QueueName.DOMAIN_EVENTS`, and marks them published.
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

      const jobs = rows.map((row) => ({
        name: row.event_type,
        data: {
          id: row.id,
          sourceSchema: schema,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          eventType: row.event_type,
          payload: parseJsonObject(row.payload),
          headers: parseJsonHeaders(row.headers),
          createdAt:
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : new Date(row.created_at).toISOString(),
        },
        opts: {
          jobId: `${schema}_${row.id}`,
          removeOnComplete: true,
          attempts: 3,
          backoff: { type: 'exponential' as const, delay: 1000 },
        },
      }));

      await this.queue.addBulk(jobs);

      if (
        this.searchIndexQueue &&
        (schema === 'catalog' || schema === 'inventory' || schema === 'seller')
      ) {
        const searchJobs: Array<{
          name: string;
          data: SearchIndexJob;
          opts: {
            jobId: string;
            removeOnComplete: boolean;
            attempts: number;
            backoff: { type: 'exponential'; delay: number };
          };
        }> = [];

        for (const row of rows) {
          const timestamp =
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : new Date(row.created_at).toISOString();

          if (schema === 'seller') {
            if (row.event_type === 'seller.status_changed' || row.event_type === 'seller.created') {
              searchJobs.push({
                name: row.event_type,
                data: {
                  action: 'reindex_seller',
                  sellerId: row.aggregate_id,
                  sourceEvent: row.event_type,
                  timestamp,
                },
                opts: {
                  jobId: `search_${schema}_${row.id}`,
                  removeOnComplete: true,
                  attempts: 3,
                  backoff: { type: 'exponential', delay: 1000 },
                },
              });
            }
            continue;
          }

          const searchJob = toSearchIndexJob(row, parseJsonObject(row.payload), timestamp);
          if (searchJob) {
            searchJobs.push({
              name: row.event_type,
              data: searchJob,
              opts: {
                jobId: `search_${schema}_${row.id}`,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
              },
            });
          }
        }

        if (searchJobs.length > 0) {
          await this.searchIndexQueue.addBulk(searchJobs);
        }
      }

      const ids = rows.map((r) => r.id);
      await tx.$executeRawUnsafe(
        `UPDATE "${schema}"."outbox" SET published_at = NOW() WHERE id = ANY($1::uuid[])`,
        ids,
      );

      return rows.length;
    });
  }
}
