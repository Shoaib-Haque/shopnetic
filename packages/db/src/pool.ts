import { z } from 'zod';

/**
 * Connections each process may open (RV-13). Prisma's own default is 2 x CPU cores + 1, so on a
 * 28-core server two processes already pass Postgres's limit of 100 and everybody gets "too many
 * clients". Sum for one of each: api 20 + workers 15 + search-indexer 6 = 41; two api copies and two
 * workers during a rolling release = 76, which leaves room for migrations and psql.
 */
export const DB_POOL_SIZE = { api: 20, workers: 15, searchIndexer: 6, script: 5 } as const;

const poolSizeSchema = z.coerce.number().int().min(1).max(200);

/**
 * `DATABASE_URL` with a connection limit. A `connection_limit` in the URL wins, then
 * `DATABASE_POOL_SIZE`, then the default of the calling process.
 */
export function pooledDatabaseUrl(
  defaultSize: number,
  source: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const raw = source['DATABASE_URL'];
  // Prisma reports a missing or broken address itself.
  if (!raw || !URL.canParse(raw)) return raw;
  const url = new URL(raw);
  if (url.searchParams.has('connection_limit')) return raw;

  const wanted = source['DATABASE_POOL_SIZE'];
  const parsed = poolSizeSchema.safeParse(wanted || defaultSize);
  if (!parsed.success) throw new Error('DATABASE_POOL_SIZE must be a whole number from 1 to 200');
  url.searchParams.set('connection_limit', String(parsed.data));
  return url.toString();
}

/** Prisma client options for a process with this default pool size. */
export function poolOptions(defaultSize: number): { datasourceUrl?: string } {
  const url = pooledDatabaseUrl(defaultSize);
  return url ? { datasourceUrl: url } : {};
}
