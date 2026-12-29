# 11 — Search & Catalog

Status: DRAFT
Related: `07-data-model.md`, `02-architecture.md`, `26-catalog-options-variants-brands.md`, `27-merchandising-and-ranking.md`

> Full option/variant/brand/media modeling and all corner cases:
> **`26-catalog-options-variants-brands.md`**. Result **ordering / ranking** on
> home, category, and search shares its signal set and event pipeline with
> **`27-merchandising-and-ranking.md`** — section 6 below is the search-specific view.

## 1. Catalog modeling recap

- **Category** tree (ltree `path`); per category, admin configures which
  **Option Types** apply (required/optional, variant-forming or attribute) and
  the value source — see `26` section 2.
- **Product** = shared catalog concept (localized title/description, brand
  optional, spec jsonb), owned by Catalog context, moderated.
- **Variant/SKU** = one combination of one Option Value per the product's chosen
  Option Types (0..n axes); modeled as `variant` + `variant_option_value` rows,
  **not** a JSONB blob in the source of truth (`26` section 3).
- **Brand** is optional per product depending on `category.brand_requirement`;
  sellers can propose unlisted brands via `brand_request` (`26` section 6).
- **Offer** = a seller's price+stock+condition for a SKU (Inventory context).
- A PDP shows one Product, its variants, and all active Offers with a **buy-box**
  winner.

### Why Product/Offer split

Prevents catalog pollution (10 sellers of the same phone = 1 PDP, not 10),
enables price comparison, concentrates SEO equity, and lets ranking/buy-box logic
compare sellers fairly.

### Catalog governance (keeps quality up)

- Sellers attach to existing Products freely (create an Offer).
- New Product / edits to shared fields → `product_edit_request` → Catalog
  moderation (Admin) → approve/merge/reject.
- Duplicate detection on title + brand + gtin at submission time.
- Attribute validation against category schema at write time.

## 2. Search engine choice

| Option | Verdict |
|--------|---------|
| **OpenSearch / Elasticsearch** | Target. Facets, custom relevance, synonyms, analyzers, geo, aggregations, scale. More ops. |
| **Meilisearch / Typesense** | Great DX, typo-tolerance out of the box, fast to ship. Use for **MVP**, migrate if relevance/scale needs outgrow it. |
| Postgres FTS | Fine for admin/internal search; not for storefront relevance/facets. |

**Plan**: MVP on Meilisearch (or OpenSearch if the team is comfortable), behind a
`SearchService` interface so swapping is a driver change, not a rewrite.

## 3. Index design (read model — rebuildable, not source of truth)

One primary index `products` (denormalized document per Product, or per
Variant if variant-level facets/pricing matter — likely **per Variant** so
size/color filters and price ranges work):

```
{
  variantId, productId, slug,
  title, brand, brandSlug,
  categoryId, categoryPath: ["electronics","electronics/laptops"],
  attributes: { color: "black", ram_gb: 16, ... },
  priceMin, priceMax, currency,           // across active offers
  onSale, availability: "in_stock",
  sellerIds: [...], sellerCount,
  bestSellerId, buyboxPrice,
  ratingAvg, ratingCount,
  popularity, salesRank, createdAt,
  isActive, isAdult, restricted
}
```

- **One card per product (built 2026-11-17).** Documents are per variant; the
  storefront query sets `distinct: productId` (so `productId` must be
  filterable) and uses **exhaustive pagination** (`page` + `hitsPerPage`, not
  `offset`/`limit`) — only in that mode does Meilisearch count `totalHits`,
  `totalPages` and facet counts per *product*; offset/limit falls back to
  per-variant estimates. The best-ranked variant under the current sort/filter
  represents the product.
- Index settings live in `apps/search-indexer/src/meilisearch/setup.ts` and
  are re-applied on indexer start. Every attribute the API filters, sorts or
  `distinct`s on must be listed there (a missing sortable `priceRangeMinor.max`
  made "Price: High to Low" fail until 2026-11-17). Each indexer must point
  at its *own* Meilisearch (`MEILISEARCH_HOST`) — the default is
  `localhost:7700`, so a second checkout running an indexer without the env
  var silently overwrites the main index settings.
- **Shop page fields (built 2026-11-17).** Each document carries
  `sellerSlugs` / `inStockSellerSlugs` (filterable; approved sellers with a
  live shop only) and `sellerOffers` (each seller's best offer on the variant:
  in-stock first, then cheapest; price, list price, currency, stock). The
  search API's `sellerSlug` param filters to one shop and makes `inStockOnly`
  mean that shop's stock; cards read that shop's price from `sellerOffers`.
  **Limit:** sorting and price filters still use `buyBoxPriceMinor`, so the
  shop page hides price sorts and the price filter rather than order cards by
  another seller's price. Exact per-seller sorting needs one document per
  (variant, seller) — not worth it yet. Seller status / shop slug changes
  trigger an automatic `reindex_seller` job via the outbox relay
  (`seller.status_changed` / `seller.created`), updating `sellerSlugs` and
  `inStockSellerSlugs` immediately in Meilisearch.
- The shop endpoint (`GET /catalog/v1/sellers/:slug?page&sort`) is the
  database-backed fallback: approved sellers only, one row per product at the
  shop's own price, pages of 24, sorts newest / price (it *can* sort by the
  shop's price). It groups offers directly in PostgreSQL via `DISTINCT ON (v.product_id)`
  in CTE `product_best_offers` with outer sorting and `LIMIT/OFFSET`, matching
  the in-stock-first then cheapest-offer precedence.
- The cover image (`primaryImageUrl`) is the first **active** image,
  untagged before colour-tagged (pending/rejected images were indexed before
  2026-11-17), and the description text is read from the TipTap doc (the
  indexer used to call `.replace` on it and would throw for any product with a
  description).
- Separate indexes later: `sellers`, `categories`, `suggestions` (query
  autocomplete), `synonyms`.
- Per-locale index when i18n lands.

## 4. Indexing pipeline

Event-driven, eventually consistent:

```
Catalog/Inventory/Reviews events  ──►  RabbitMQ  ──►  Indexer worker (BullMQ)
   (product.updated, offer.price_changed, offer.stock_changed,
    review.published, product.approved, offer.suppressed)
                                          │
                                          ▼
                              build/patch document ──► Search engine bulk API
```

- **Debounce/coalesce** rapid changes per variant (e.g. bulk price import) into
  one reindex.
- **Full reindex** job (scheduled weekly + on-demand) rebuilds from Postgres via
  a stable cursor; zero-downtime via alias swap (`products_v2` → alias
  `products`).
- **Orphan document cleanup (Finding A7)**: Full catalog reindexing must purge obsolete or hard-deleted documents from Meilisearch. Standard in-place document addition does not prune variants removed, deactivated, or pruned by seed/migration resets. Full reindexing addresses this via an isolated timestamped temporary index (`products_tmp_<timestamp>`), copying settings/filterable/sortable attributes, streaming all active variants from PostgreSQL, and executing an atomic index swap via Meilisearch `swapIndexes([ { indexes: ['products', 'products_tmp_<timestamp>'] } ])` before dropping the old index. Alternatively, single-index reindexers execute a diff-and-delete sweep (`deleteDocuments` for all Meilisearch IDs absent from the current DB snapshot).
- **Backfill/repair** job compares counts + checksums, fixes drift.
- Indexer is idempotent; out-of-order events resolved by `updatedAt`/version.
- **Which outbox events reach the indexer (fixed 2026-11-30):** the workers outbox relay (`toSearchIndexJob` in `apps/workers/src/outbox/outbox-relay.ts`) maps the names the API really writes: `product.*`, `variant.*`, `media.*` (by owner), `offer.*`, `stock.*` (by `offerId`, resolved to the variant by the indexer) and `catalog.draft_*`, plus `seller.created` / `seller.status_changed` (`reindex_seller`). Every mapped job is an `upsert`: the indexer rebuilds the variant/product document and removes it only when the product, the variant or its last live offer is gone, so deleting one seller's offer never drops a variant other sellers still sell. Brand, category, option-type and value-set renames carry no product id and still need a reindex. Before this fix the relay matched `inventory.offer_*` / `catalog.product_*`, which the API never writes, so no live change reached search.
- DLQ + alert on indexing failures; stale-document age metric.

## 5. Query features

| Feature | Notes |
|---------|-------|
| Full-text | Title, brand, category, key attributes, synonyms. Weighted fields (title > attributes > description). |
| Typo tolerance | 1–2 edits by term length; not on very short tokens. |
| Autocomplete / suggestions | Prefix index on titles + popular queries; category & brand suggestions; returns fast (<50ms). **Built (2026-11-18, D12):** `GET /catalog/v1/search/suggest?q=&categoryPath=&locale=` (`q` 2–64 chars) → `{ query, suggestions ≤5 {text, highlight[[start,end)]}, categories ≤3 {slug, path[], name, count}, products ≤4 {productId, slug, title, imageUrl, priceMinor, currency} }`. One Meilisearch query on the existing index (12-hit pool, `distinct: productId`, `categoryPath` facet): completions are brand/title/category names where every query token starts a word; categories are the hits' leaf categories ranked by facet count; one product row per slug. Public, `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`, per-IP limit 600/min, `503 SEARCH_UNAVAILABLE` on engine failure. Storefront BFF `/api/search/suggest` validates (`400 INVALID_QUERY`), times out after `SEARCH_SUGGEST_TIMEOUT_MS` (1500) → `504`, relays Cache-Control on 200 only. "Popular queries" need query logging — not built. ~7ms locally. |
| Facets / filters | Category, brand, price range, rating, attributes (per category), availability, seller, condition, on-sale. Counts shown. **Built:** category (`categoryPath`), brand by slug (`brandSlugs`, repeated query key; `brandIds` still accepted), price (`minPrice`/`maxPrice`, minor units, on `buyBoxPriceMinor`), availability (`inStockOnly`). Brand facet returns `{ slug, name, count }` with names resolved from the catalog; it is **disjunctive** (counts ignore the brand filter itself via a second facet-only query in one multi-search) and always includes selected brands (count 0 if other filters exclude them). Price `facetStats` come from faceting `buyBoxPriceMinor`. All filter values are quoted/escaped before they reach the Meilisearch filter string; attribute keys must be plain identifiers. |
| Sorting | Relevance (default), price ↑/↓, rating, newest, best-selling. |
| Pagination | Cursor/`search_after`; cap deep pages. **Built:** numbered pages (`page`, `limit` ≤ 100), exhaustive mode (exact totals), capped by `maxTotalHits` 5000. |
| Errors | **Built:** an engine failure returns `503 SEARCH_UNAVAILABLE`, never an empty result set — clients show an error state, not "no results" (`CODING-RULES.md` section E5). |
| Synonyms & stopwords | Managed list, editable by Admin (e.g. "laptop"="notebook"). |
| Redirects / curation | Admin can pin results or redirect a query ("gift card" → landing page). |
| "Did you mean" / zero-results | Spellcheck suggestion + relaxed query + popular fallback. **Not built (2026-11-18):** Meilisearch has no suggestion API, and its typo tolerance already returns results for most misspellings; `suggestion` stays `null` until query logging gives us popular corrections. |
| Personalization (later) | Boost by user's category affinity; keep as a re-rank layer. |

## 6. Relevance & ranking

Base text score, then business boosts (tunable, config not code):
- In-stock ≫ out-of-stock (near-exclude OOS from default view).
- Seller quality (health score), product rating & review count.
- Popularity / sales velocity (time-decayed).
- Price competitiveness for the query intent.
- Freshness for "new" intent.
- Penalize high cancellation/return rate sellers.
- Never let paid placement silently override — sponsored results (future) are
  labeled and slotted.

A/B test ranking changes; log query → results → clicks → conversions for offline
evaluation (nDCG). Guard against feedback loops (popular gets more popular).

## 7. Buy-box algorithm (which offer is default on PDP / used in search price)

### v1 Implemented Algorithm (`apps/api/src/inventory/buybox.service.ts`) — Built
In the modular monolith backend, Buy-Box evaluation is computed synchronously upon offer and inventory transactions and cached in `inventory.buybox`:
1. **Candidate Pool**: Active offers (`status = 'active'`, `deletedAt IS NULL`) qualifying under `totalAvailable > 0 || backorder` (where backorder allows listings to qualify even when available on-hand stock is 0, via `o.stocks.some(s => s.backorder)`).
2. **Pricing Resolution**: Evaluates promotional window (`saleStartsAt <= now` and `saleEndsAt >= now`) via the shared pure helper `activeSalePriceMinor(offer, now)` in `@shopnetic/contracts`. When within an active promotional window and `salePriceMinor` is configured, `effectivePrice = salePriceMinor`; otherwise falls back cleanly to regular `priceMinor`. Used identically across `buybox.service.ts`, `storefront.service.ts` (PDP offers & shop SQL grouping), and `document-builder.ts` (search index documents).
3. **Winner Ranking**:
   - Primary: Lowest `effectivePrice`.
   - Secondary: Highest `totalAvailable` (stock depth).
   - Tertiary: Lowest `handlingDays` (faster dispatch).
   - Tie-breaker: Earliest `createdAt` timestamp.
4. **Aggregate Output & Freshness Transitions**: Computes `minPriceMinor`, `maxPriceMinor`, `sellerCount`, and `winningSellerName` (from Seller shop displayName). When a sale window transitions (starts or ends), `apps/workers`'s `sale-window-sweeper` explicitly recalculates `inventory.buybox` for each transitioned variant before enqueuing a `variant.sale_window_transition` search upsert (`attempts: 3` with backoff). This ensures that upon sale expiration, `inventory.buybox` row reverts to the active regular or next-best offer price and Meilisearch document `buyBoxPriceMinor` and `priceRangeMinor` update immediately, eliminating stale expired prices on storefront listing cards. If any variant recalculation fails, the sweeper retains the Redis watermark without advancing.

### Future Target Algorithm (Aspirational / Extraction Milestone)
Score offers using weighted composite indexing: price (including dynamic regional shipping rate calculation), seller health metric, historical fulfillment rating, and return rate. Highest aggregate score wins; ties broken by price then recency. Show "N other offers from $X".

## 8. Category browse vs search

Same query backend; category browse = filtered query on `categoryPath` with
category-specific facet config and (optionally) a curated default sort +
merchandised pins.

## 9. Operational concerns

- Search service is **independently scalable** (read-heavy, spiky) — first
  extraction candidate.
- Circuit breaker: if search is down, storefront falls back to a Postgres-backed
  "browse by category" + cached popular lists, with a banner.
- Built 2026-12-29 (RV-16, 21, 147): search answers are kept 15 seconds per API process, brand names and counts 60
  seconds. The price facet is not requested, so `facets.priceStats` stays at its default 0/0; no page reads it. Writers
  take a number per variant in Redis (`search:write-order:*`), so older data never replaces newer data. Each search call
  has a limit of 3 seconds; after three timeouts in a row the API answers `SEARCH_UNAVAILABLE` at once for 5 seconds.
  The fallback to Postgres for category pages above is **not built** (RV-53).
- Index size/shard planning; snapshot backups (even though rebuildable — faster
  recovery).
- Query logging (sampled) → analytics: top queries, zero-result queries (feed
  merchandising & synonym list), latency percentiles.
- Protect against scraping: rate-limit, no full-catalog dump via pagination.

## 10. Open questions (→ `22`)

- Variant-level vs product-level index (leaning variant-level).
- Meilisearch vs OpenSearch for launch.
- How much personalization in v1 (leaning: none beyond recently-viewed boosts).

---

## Changelog

- 2026-12-29 — Search limits, short memory of answers and write order (RV-15, 16, 20, 21, 146, 147): section 9. The load test with 100k products is open.
- 2026-12-16 — Curated "Featured" row above the results (`49` CM-T48): up to 4 hand-picked products from `GET /catalog/v1/slots/featured`, for a whole search text or a category, on page 1 with the default sort and no filters. It is a separate request: ranking, counts and the result list do not change.
- 2026-12-25 — The indexer writes picture URLs with `STORAGE_PUBLIC_BASE_URL` (before it always used `http://localhost:4000/uploads`). It does not start in production without it. After setting it on a server: run one full reindex.
- 2026-11-30 — Search freshness fix (Claude, from seller manual test C1): the outbox relay matched event names the API never writes, so new or changed offers, stock and products never reached the index (only a full reindex did). Relay now maps the real names, every job is an upsert, `SearchIndexJob.offerId` added for stock events. **Review: run one full reindex** (`pnpm --filter @shopnetic/search-indexer reindex`) to catch up on changes missed so far.
- 2026-11-18 — Storefront Phase 11: built header autocomplete — `GET /catalog/v1/search/suggest` (contract `searchSuggestRequestSchema` / `searchSuggestResponseSchema` in `packages/contracts/src/search.ts`), storefront BFF `/api/search/suggest` sharing `features/catalog/bff/search-proxy.ts` with `/api/search`; section 5 rows updated ("Did you mean" deliberately not built). UI tests: plan/04 Group 6b + 10.5–10.7.
- 2026-11-18 — Finding A7 documentation: documented search index orphan document cleanup strategy using atomic temporary index swap (`swapIndexes`) or diff-and-delete sweep during full reindexing.
- 2026-11-18 — Storefront Phase 9 (Buy-box recalculation on sale transition & card price reversion): updated Section 7: `sale-window-sweeper` now recalculates `inventory.buybox` for each transitioned variant before enqueuing `variant.sale_window_transition` search upserts (`attempts: 3` with backoff); added Redis watermark failure guard; added dev script `catalog:recalc-promotions` to recompute promotional buyboxes across the catalog.
- 2026-11-18 — Storefront Phase 9 (Sale-window correctness & search freshness): unified promotional sale price calculation across BuyBox, PDP offers, shop SQL grouping, and Meilisearch document builder via shared pure helper `activeSalePriceMinor(offer, now)` in `@shopnetic/contracts`; bound JS `${now}` in shop PostgreSQL queries; added periodic BullMQ job scheduler (`sale-window-sweeper` in `apps/workers`) with Redis watermark (`search:sale-window:last-run`) and lookback to automatically dispatch deduplicated variant upsert jobs to `search_index` queue as sale windows start or end.
- 2026-11-17 — Storefront Phase 8 (Search freshness & shop SQL grouping): added `reindex_seller` BullMQ action to `SearchIndexJob` (`packages/events`); wired `seller.status_changed` and `seller.created` in outbox relay to enqueue `reindex_seller`; implemented `handleReindexSeller` in search indexer to batch-refresh variant documents when seller status changes; migrated shop endpoint (`/catalog/v1/sellers/:slug`) from in-memory grouping to PostgreSQL `DISTINCT ON (v.product_id)` in CTE `product_best_offers` with outer sorts and `LIMIT/OFFSET`.
- 2026-11-17 — Housekeeping: added `apps/search-indexer/.env.example` and isolation docs; seeded default variant `JEANS-SLIM-32` and retail offer for `slim-fit-jeans`; tracked seed media fixtures in `apps/api/public/seed-media/` with `CREDITS.md`.
- 2026-11-17 — Shop page support: `sellerSlugs` / `inStockSellerSlugs` / `sellerOffers` in the document, `sellerSlug` search filter, the price-sort limitation; shop endpoint as the database fallback; cover image limited to active media; description text read from TipTap docs. **Needs a full reindex** (`pnpm --filter @shopnetic/search-indexer reindex`).
- 2026-11-17 — Search API hardening for the storefront listing redesign: `distinct` per product with exhaustive pagination, brand filter/facet by slug with display names and disjunctive counts, price `facetStats`, escaped filter values, `503 SEARCH_UNAVAILABLE` on engine failure, `productId` filterable and `priceRangeMinor.max` sortable in the indexer settings; documented the per-checkout `MEILISEARCH_HOST` pitfall.
- 2026-10-09 — Synchronized Section 7 Buy-Box algorithm with promotional window comparison (`saleStartsAt..saleEndsAt`) and backorder qualification (`totalAvailable > 0 || backorder`). Relocated Category Hierarchy UI Tests Specification to `plan/26-catalog-options-variants-brands.md` Section 15 to unify catalog testing matrices.
- 2026-08-31 — Initial draft.
