import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  REDIS_URL: z.string().default('redis://localhost:6380'),
  DATABASE_URL: z
    .string()
    .default('postgresql://shopnetic:shopnetic@localhost:5433/shopnetic?schema=identity'),
  MEILISEARCH_HOST: z.string().default('http://localhost:7700'),
  MEILISEARCH_API_KEY: z.string().default('shopnetic_master_key_dev'),
  MEILISEARCH_INDEX_PRODUCTS: z.string().default('products'),
  CONCURRENCY: z.coerce.number().int().min(1).max(20).default(5),
});

export type SearchIndexerEnv = z.infer<typeof schema>;

export function loadSearchIndexerEnv(
  overrides: Record<string, string | undefined> = {},
): SearchIndexerEnv {
  return schema.parse({
    NODE_ENV: overrides.NODE_ENV ?? process.env.NODE_ENV,
    REDIS_URL: overrides.REDIS_URL ?? process.env.REDIS_URL,
    DATABASE_URL: overrides.DATABASE_URL ?? process.env.DATABASE_URL,
    MEILISEARCH_HOST: overrides.MEILISEARCH_HOST ?? process.env.MEILISEARCH_HOST,
    MEILISEARCH_API_KEY: overrides.MEILISEARCH_API_KEY ?? process.env.MEILISEARCH_API_KEY,
    MEILISEARCH_INDEX_PRODUCTS:
      overrides.MEILISEARCH_INDEX_PRODUCTS ?? process.env.MEILISEARCH_INDEX_PRODUCTS,
    CONCURRENCY: overrides.CONCURRENCY ?? process.env.CONCURRENCY,
  });
}
