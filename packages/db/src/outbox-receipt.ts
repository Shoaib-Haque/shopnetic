/** Outbox tables whose rows become jobs. */
const OUTBOX_TABLES = ['catalog', 'inventory', 'seller', 'identity', 'cart', 'orders', 'review'];

/** `queued_at`: the event job. `search_queued_at`: the search job, only in the first three tables. */
export type OutboxReceiptColumn = 'queued_at' | 'search_queued_at';

export interface OutboxReceiptDb {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

/**
 * The job of an outbox row is done: the relay must not send it again (RV-151). There is no
 * `IS NOT NULL` in the condition on purpose: a quick job can get here before the relay has saved the
 * time, and then this update has to wait for the row and not skip it.
 */
export async function clearOutboxReceipt(
  db: OutboxReceiptDb,
  schema: string,
  rowId: string,
  column: OutboxReceiptColumn,
): Promise<void> {
  if (!OUTBOX_TABLES.includes(schema)) return;
  await db.$executeRawUnsafe(
    `UPDATE "${schema}"."outbox" SET ${column} = NULL WHERE id = $1::uuid`,
    rowId,
  );
}

const SEARCH_JOB_ID = /^search_(catalog|inventory|seller)_([0-9a-f-]{36})$/;

export const searchJobId = (schema: string, rowId: string): string => `search_${schema}_${rowId}`;

/** Clears the search column for a job made by the relay; other search jobs have no outbox row. */
export async function clearSearchReceipt(
  db: OutboxReceiptDb,
  jobId: string | undefined,
): Promise<void> {
  const [, schema, rowId] = SEARCH_JOB_ID.exec(jobId ?? '') ?? [];
  if (schema && rowId) await clearOutboxReceipt(db, schema, rowId, 'search_queued_at');
}
