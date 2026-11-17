# @shopnetic/search-indexer

Catalog search indexing worker and CLI service for Shopnetic. Consumes queue events from BullMQ to index products into Meilisearch, and provides a reindex CLI command.

## Running

```bash
# Start background queue consumer
pnpm --filter @shopnetic/search-indexer dev

# Trigger full catalog reindex
pnpm --filter @shopnetic/search-indexer reindex
```

## Multi-Checkout / Isolation Note

Each checkout's indexer and API must point at their own isolated instances of PostgreSQL, Redis, and Meilisearch.

A second checkout needs its own `.env` for **BOTH** `apps/api` and `apps/search-indexer`, pointing at its own ports (e.g. Postgres `5434`, Redis `6381`, Meilisearch `7701`). Without an explicit `.env` containing `MEILISEARCH_HOST`, the search-indexer falls back to the default `http://localhost:7700`, which silently overwrites the primary checkout's search index.
