import type { Redis } from 'ioredis';

/** Longer than any job; a lost number only costs one extra write. */
const KEEP_SECONDS = 3600;

export interface WriteOrder {
  /** Takes the next number of each variant, before it is read from the database. */
  begin(variantIds: readonly string[]): Promise<Map<string, string>>;
  /** Of these, the variants that somebody else began to write after us. */
  overtaken(taken: ReadonlyMap<string, string>): Promise<string[]>;
}

/**
 * RV-21: two jobs of one variant can run at the same time, also in two copies of this program. The one
 * that read the older state may write last. So each writer takes a number before it reads and looks
 * after its write whether a later number is out; then it reads and writes that variant again.
 */
export function createWriteOrder(
  redis: Pick<Redis, 'pipeline' | 'mget'>,
  indexUid: string,
): WriteOrder {
  const key = (id: string) => `search:write-order:${indexUid}:${id}`;
  return {
    async begin(variantIds) {
      const pipeline = redis.pipeline();
      for (const id of variantIds) pipeline.incr(key(id)).expire(key(id), KEEP_SECONDS);
      const replies = (await pipeline.exec()) ?? [];
      return new Map(
        variantIds.map((id, i) => {
          const [err, number] = replies[i * 2] ?? [new Error('no answer from Redis')];
          if (err) throw err;
          return [id, String(number)];
        }),
      );
    },

    async overtaken(taken) {
      const ids = [...taken.keys()];
      if (ids.length === 0) return [];
      const now = await redis.mget(ids.map(key));
      return ids.filter((id, i) => now[i] !== taken.get(id));
    },
  };
}
