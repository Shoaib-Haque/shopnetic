# D: Catalog, search, seller, digital goods: code sweep (2026-12-23)

Read-only audit of `/var/www/html/idea/shopnetic-review` (dev-shb, HEAD 1c2a0d99). All paths below are relative to that checkout. Nothing was run. Only files were read.

## Coverage

| Sub-area | Result |
| --- | --- |
| Bulk CSV offer import (API dry-run/commit `apps/api/src/inventory/bulk-offer.service.ts`, worker `apps/workers/src/catalog-import/bulk-import-processor.ts`, contracts `bulk-import.ts`) | checked, findings: CAT-01, CAT-02, CAT-03, CAT-09, CAT-11 |
| Buy box recalculation in workers (`recalculate-buybox.ts`, shares `resolveBuybox`) | checked, clean |
| Outbox relay (`apps/workers/src/outbox/outbox-relay.ts`): schema list, event mapping to search jobs | checked, findings: CAT-03 (media part = F-005), CAT-04 |
| Search indexer (`apps/search-indexer/src/indexer/*`): upsert, delete, reindex_seller, reindex_all, document builder | checked, findings: CAT-05 |
| Search API filter building (`apps/api/src/search/search.service.ts`, quoting of user values) | checked, clean |
| Catalog: brands (update, merge), categories, option types, value sets: OCC and outbox | checked, findings: CAT-04, CAT-12 |
| Catalog: media (`media.service.ts` create/update, main image gate, outbox payloads) | checked, findings: F-005 confirmed. The main-image gate is correct both ways: it is blocked on assignment (`:153`, `:417-423`) and revoked on reject (`:424-430`) |
| Catalog: admin media form Kind toggle (`product-media-dialog.tsx`) | checked, findings: F-023 partly (see below) |
| Shadow drafts (`services/shadow-draft.service.ts`): diff, review | checked, findings: F-011 confirmed, CAT-07 |
| Product update (`product.service.ts`), variant outbox events | checked, clean apart from the OCC pattern in CAT-12 |
| Offers / stock / warehouses (`offer.service.ts`, `stock.service.ts`, `warehouse.service.ts`, seller routes in `seller-catalog.controller.ts`) | checked. Seller routes give 404 on other sellers' rows (`seller-catalog.controller.ts:286-289`, `:443-446`, `:460-463`). Clean apart from CAT-01 and CAT-02 |
| Seller onboarding / shop settings (`seller.service.ts` updateMyShop, `shop-settings-form.tsx`, storefront `shop-header.tsx`) | checked, findings: CAT-06, CAT-10 |
| KYC (`kyc.service.ts`, `seller-kyc.controller.ts`, `admin-kyc.controller.ts`, admin queue view) | checked, findings: F-003 confirmed, CAT-09. The admin queue patches rows in place (`kyc-queue-view.tsx:125`) |
| Digital goods: seller files and keys (`digital.service.ts`), buyer links / key view / refund (`buyer-digital.service.ts`, `packages/payments/src/digital/refund.ts`, `key-hold.ts`, `offer-status.ts`) | checked, findings: CAT-01, F-031 confirmed. Download count, key view and refund all lock the access row and check again (`buyer-digital.service.ts:344-351`, `refund.ts:50-71`), so the refund vs. key-view race is closed |
| Storefront SEO: robots, sitemap, JSON-LD serializer, noindex per page, `'use client'` on pages/layouts | checked, findings: CAT-08 (covers F-015/F-016). The JSON-LD escaping in `lib/json-ld.tsx` is correct. No page or layout uses `'use client'` |
| Not reached in depth | category-option service and dialog; value-set item staging; catalog-health; product proposals by sellers (`seller-catalog.controller.ts` product paths); storefront PDP `generateMetadata` field by field; seller portal KYC page UI; migrations and indexes for these areas (no new migration was reviewed) |

## Gemini findings

- **F-003: CONFIRMED.** At `apps/api/src/seller/kyc.service.ts:168-173`, a marketplace caller viewing another seller's document gets `403 FORBIDDEN`, not 404, so the document id is shown to exist. `reviewDocument` (`:253` doc update, `:263` findMany, `:288` seller update) and `submitDocument` (`:112` create, `:123` update) are separate writes with no `$transaction`. Two staff verifying two documents of one seller at the same moment can leave `seller.kycStatus='pending'` when every document is `verified`. That status drives the storefront "Verified" badge (`catalog/storefront.service.ts:403`, `:692`). Impact is a badge only: plan/05:24 keeps KYC separate from approval.
- **F-004: CONFIRMED, and worse.** The worker writes no inventory outbox row at all (`bulk-import-processor.ts:216-300`, `:326-332`), so search and the live PDP never see CSV changes. The status sync ignores `backorder` and counts `onHand - reserved` (`:281-297`), while `StockService.syncOfferStatus` uses `backorder || onHand > 0` (`stock.service.ts:312-313`). The same import also skips the price and digital checks: see CAT-01 and CAT-02.
- **F-005: CONFIRMED.** `media.service.ts:452-455` (update), `:508` (delete), `:647-650` (tag) and `:688-691` (untag) carry no `ownerType`/`ownerId`. `toSearchIndexJob` (`outbox-relay.ts:120-125`) then has no product or variant id and returns null (`:127`). The document builder picks the cover from active media (`document-builder.ts:~195-206`), so a rejected or deleted cover image stays on listing cards until the next product or offer event.
- **F-011: CONFIRMED.** `shadow-draft.service.ts:492`, `:507`, `:523-524`, `:532` and `:547` fall back to the raw UUID when the brand or category row is missing. Related gaps: a soft-deleted brand is shown by name with no "(deleted)" tag (the `findUnique` has no `deletedAt` check), and the price diff hard-codes `$` (`:582-583`, L1).
- **F-014: PARTLY.** The product path does not prune (`search-index-processor.ts:159-176`). But each variant status change or delete writes its own `variant.updated`/`variant.deleted` event (`variant.service.ts:299`, `:326`; `product.service.ts:538`), and that event goes through the variant path, which deletes the document (`:120-131`). So stale documents only appear when a variant event is lost. The full-reindex orphan part is the known open item A7 (`plan/FEATURE-INDEX.md:233`, `plan/11:134`).
- **F-015: CONFIRMED.** `apps/storefront/src/app/robots.ts:10`: `/account/`, `/cart/` and `/checkout/` never match `/en/...`. The effect is crawl waste rather than indexing: cart, checkout and account pages all set `robots: { index: false }` themselves. One exception: `app/[locale]/account/messages/page.tsx` has no noindex.
- **F-016: PARTLY.** The "unguarded fetch kills the sitemap" part is REFUTED: `fetchCategories` and `searchProducts` both catch internally and return `[]` or `null` (`features/catalog/api.ts:55-66`, `:117-142`). The 100-product cap is CONFIRMED (`sitemap.ts:88`, and the contract maximum is 100 at `contracts/src/search.ts:139`). plan/10:89-91 describes segmented product sitemaps plus `sitemap-sellers.xml`. Neither exists, and no shop URLs are emitted, yet the row is "Shipped" (`FEATURE-INDEX.md:225`).
- **F-018 (seller shop part): CONFIRMED.**
  - `seller.service.ts:657-664` checks the timestamp in memory, then writes `shop.update({ where: { id } })` at `:666`, so it is not an atomic check-and-write. `expectedUpdatedAt` is also optional in the contract (`contracts/src/seller.ts:176`).
  - `shop-settings-form.tsx:91-93` sends `undefined` for an emptied description, logo or banner. The field is then left out of the JSON, so a seller cannot clear it.
  - For contrast, `updateMyBusinessAddress` already does the check and write in one step (`:715-723`).
- **F-023: PARTLY (mostly REFUTED).** When the file key's kind does not match, nothing is cleared (`product-media-dialog.tsx:853-861`, `:891-896`). Poster and duration therefore stay in the form and survive Video → Image → Video. The real leftover is that a poster or duration typed for a video stays in the form and is sent on an Image create (`:700`, `:706`). Cosmetic. No round-trip data is lost.
- **F-024: CONFIRMED (doc lag only).** `OUTBOX_SCHEMAS` (`outbox-relay.ts:13-21`) has 7 schemas, matching the 7 `@@map("outbox")` models in `schema.prisma` (identity, catalog, seller, inventory, cart, orders, review). `FEATURE-INDEX.md:300` still says "now 6", and the relay's own doc comments say "4 schemas" (`outbox-relay.ts:166-170`, `:270-272`).
- **F-027 (seller shop part): CONFIRMED.** The tab labels "Store Profile" and "Identity & KYC Verification" are hard-coded (`shop-settings-form.tsx:155`, `:161`). The same form also shows the raw error code to the seller: `${code}: ${message}` at `:113` (F1).
- **F-031: CONFIRMED (LOW).** `packages/payments/src/digital/key-hold.ts:48-55` uses `LIMIT n FOR UPDATE` with no `SKIP LOCKED`. The second checkout waits for the first. Postgres then checks the locked rows again, finds they are no longer `free`, and does not fetch replacements, so the second checkout gets fewer than `qty` keys and a false out-of-stock. Keys are never given out twice.

## Findings

### CAT-01: HIGH: Bulk CSV import creates live digital offers that skip the staff switch, staff review and "no stock" rule

- **Where:**
  - Rows are accepted and given a status at `apps/workers/src/catalog-import/bulk-import-processor.ts:188-196` and `:213`.
  - The new offer is created at `:242-256` with `status: initialStatus` (`active` when `initialStock > 0`, else `out_of_stock`).
  - The API path has the guards (`apps/api/src/inventory/offer.service.ts:477-490`, `:563-565`): `digitalAllowedAt` must be set, there is no stock, and the offer starts `under_review`.
  - The dry run (`bulk-offer.service.ts:178-221`) has no kind check either.
  - plan/51:267 (DG2) lists "bulk offers … do not know about digital offers yet" as a known gap for later batches. No later batch closed it, and plan/51 is marked Shipped.
- **What is wrong:** No check on product kind, `seller.digitalAllowedAt` or `digitalApprovedAt`.
- **Failure scenario:**
  1. An approved seller without the digital switch puts the SKU of any shared `digital_file` variant in a CSV with `initialStock=1`.
  2. The worker creates an `active` offer and a stock row.
  3. Buy box and checkout count a file offer as always available (`key-hold.ts:9-10`, `digitalAvailable`), so the offer can win the buy box and sell, with no files and no staff review.
  4. Buyers pay. "My downloads" has nothing to give them.
  5. With `initialStock=0` the offer is `out_of_stock`. Any later `refreshDigitalOfferStatus` would move it to `under_review`, but nothing triggers one.
- **Fix:** In the dry run and the worker, look up `product.kind`. Either reject digital SKUs with a clear row error, or apply the same rules as `OfferService.create` (switch, no stock, `under_review`). Add a worker test with a digital SKU.
- **Confidence:** likely (code path is clear; checkout acceptance of such an offer needs a live check).
- **Live check:** As a seeded approved seller with `digital_allowed_at IS NULL`, commit a CSV with the SKU of a digital-file variant and `initialStock=1`. Then run `SELECT status, digital_approved_at FROM inventory.offer WHERE variant_id=…`. Expect `active` / `NULL`. Then try to add it to the cart and check out on the storefront.

### CAT-02: HIGH: Bulk CSV import accepts price 0 and skips the sale-price and min/max checks

- **Where:**
  - `packages/contracts/src/bulk-import.ts:73` only requires digits (`/^\d+$/`), so `"0"` passes.
  - `bulk-import-processor.ts:232`, `:246` write `BigInt(validRow.priceMinor)` straight in.
  - `bulk-offer.service.ts:155-175` (dry run) uses the same schema.
  - The API rejects `priceMinor <= 0` (`offer.service.ts:501-504`), a sale price at or above the list price (`:507-511`) and `maxQty < minQty` (`:536-541`). The CSV path checks none of these.
- **Failure scenario:**
  - A seller's spreadsheet has an empty-looking price cell formatted as `0`. The import makes a $0.00 offer, it wins the buy box (lowest price), and buyers check out for free. Whether checkout or Stripe refuses a $0 parcel needs a live check. The PDP and search would still show $0.00 either way.
  - On an existing offer that has a sale price, a lower CSV list price leaves `salePriceMinor >= priceMinor`.
  - `minQty=5,maxQty=2` is stored as-is and the offer can never be bought.
- **Fix:**
  - Change the regex to `^[1-9]\d*$` and put a `superRefine` for `maxQty >= minQty` in `csvOfferRowSchema`.
  - In the worker update path, drop or reject the sale price when it is no longer below the new list price.
  - Better still, route both paths through one shared validator.
- **Confidence:** sure for validation; impact at checkout needs a live check.
- **Live check:** Dry-run a CSV row `SKU,0,USD`. Expect it in `validRows` today. After committing, check `SELECT price_minor FROM inventory.offer …` = 0 and look at the PDP buy box.

### CAT-03: MED: Media edit, delete and tag events never reach search, and CSV offer changes never reach search or the live PDP

- **Where:** see F-005 (`media.service.ts:452`, `:508`, `:647`, `:688`) and F-004 (`bulk-import-processor.ts`: no `inventory.outbox` row at all). Grouped as one finding because the fix is the same: every write that changes a search document must write an outbox row that carries its product, variant or offer id.
- **Failure scenario:**
  - Staff reject a product's cover image. Listing cards and search keep showing it.
  - A seller bulk-reprices 500 offers. Search cards, the price facets and the PDP live price do not update until something else touches each variant.
- **Fix:**
  - Add `ownerType`/`ownerId` (from `current`) to the four media payloads.
  - In the worker, write `offer.updated` / `offer.created` inventory outbox rows inside the per-row transaction. The payloads must carry `variantId`, the same shape `writeInventoryOutbox` writes.
- **Confidence:** sure.
- **Live check:** Change the price of one offer through CSV, then `SELECT count(*) FROM inventory.outbox WHERE created_at > now() - interval '5 min'` (expect 0). Fetch the Meilisearch doc for that variant and see that `buyBoxPriceMinor` is unchanged.

### CAT-04: MED: Brand merge moves products to the new brand without any product event, so search keeps the old brand

- **Where:** `apps/api/src/catalog/brand.service.ts:298-302` (`product.updateMany` relink). Only `brand.merged` is written (`:330`), and the relay does not map brand events (`outbox-relay.ts:87-99`, comment at `:86-88`). plan/11:137 notes that renames "still need a reindex". Merge is worse than a rename because `brandId` itself changes.
- **Failure scenario:** Staff merge "Samsng" into "Samsung". Every relinked product still has `brandId/brandSlug/brandName` of the soft-deleted source in Meilisearch. They vanish from the "Samsung" brand page (`brandSlug` filter, `search.service.ts:224`) and the brand facet, while the old brand page 404s.
- **Fix:** In the merge transaction, write one `product.updated` catalog outbox row per relinked product. Select the ids first, then update. Or enqueue a `reindex_brand` job. The same fix covers brand and category renames (A-type known gap).
- **Confidence:** sure.
- **Live check:** Merge two seeded brands that each have products. Then `GET /catalog/v1/search?brandSlugs=<target>`: the source brand's products are missing until a full reindex.

### CAT-05: MED: Search indexer runs 5 jobs at once with no ordering per variant, so an older snapshot can overwrite a newer one

- **Where:** `apps/search-indexer/src/main.ts:38-41` (`concurrency: env.CONCURRENCY`, default 5 at `config/env.ts:12`). Each job rebuilds the document from the database and calls `addDocuments` (`search-index-processor.ts:120-134`). Relay job ids are unique per outbox row (`outbox-relay.ts:384`), so two events for the same variant are separate jobs.
- **Failure scenario:**
  1. A stock change and a price change on one variant land within a few hundred ms.
  2. Job A reads the database (old price) and is slow (campaign prices, sellers, volume rules, buy box, images).
  3. Job B reads the database (new price) and queues its Meilisearch task first.
  4. Job A's task is applied last, so the index keeps the old price or stock until the next event for that variant.
  5. Bursty checkout and stock traffic makes this likely.
- **Fix:** Serialize per variant. Options:
  - a deduplicating job id (`search_variant_<id>`) with "latest wins", for example BullMQ `deduplication` or a debounce;
  - a per-variant Redis lock around build plus `addDocuments`;
  - store `sourceUpdatedAt` in the document and skip writes that are older.
- **Confidence:** likely.
- **Live check:** On review, fire 20 alternating price PATCHes on one offer within 1 s, wait 5 s, then compare `inventory.buybox.winning_price_minor` with the Meilisearch doc's `buyBoxPriceMinor`. Repeat a few times.

### CAT-06: MED: The shop banner URL lets a seller inject CSS into the storefront shop header, and logo/banner can point to any outside host

- **Where:**
  - `packages/contracts/src/seller.ts:173-174` only requires `z.string().url()`. This keeps the raw string and accepts `"`, `)` and `;` in the path.
  - `apps/storefront/src/features/shop/components/shop-header.tsx:41` renders `style={{ backgroundImage: \`url("${shop.bannerUrl}")\` }}`.
  - `shop-header.tsx:47-48` uses the logo as a plain `<img src>`.
- **Failure scenario:**
  - A seller sets the banner to `https://x.test/a.png");position:fixed;inset:0;z-index:9999;background-size:cover;x:("`. React's server render writes this into the `style` attribute, and the browser applies the extra declarations. The seller's image then covers the whole page, header and footer included, as a fake overlay.
  - Separately, any outside logo or banner host learns the IP of every visitor to the shop page (tracking pixel).
  - Shop edits get no staff review.
- **Fix:**
  - Allow only `https:` and the platform storage or CDN origin (or take an uploaded storage key, as products do).
  - Reject `"`, `'`, `(`, `)` and whitespace, or `encodeURI` the value before putting it in `url()`.
  - Better: render the banner as an `<img>` with `object-fit` rather than a CSS background.
- **Confidence:** likely (needs live check in the browser).
- **Live check:** `PATCH /seller/v1/me/shop` with the banner above (BFF `/api/seller/me/shop`), then open `/en/shop/<slug>` and see whether the banner covers the page.

### CAT-07: MED: Shadow-draft review checks its status and timestamp in memory, so an approve and a reject sent at once can both succeed

- **Where:** `apps/api/src/catalog/services/shadow-draft.service.ts:700-711` (status and `expectedUpdatedAt` checked on the row read at `:687`). The writes are `productShadowDraft.update({ where: { id } })` at `:723` and `:751`, and the live entity is written at `:721` without locking the draft row.
- **Failure scenario:** Two moderators open the same draft. One clicks Approve, the other Reject. Both pass the checks. Approve writes the proposed title, brand and price to the live product, then Reject overwrites the draft status to `rejected`. The live product now has changes the draft says were rejected, the seller gets a "rejected" notice, and two audit rows disagree. The same race can apply an approve twice; `assertFreshness` may then refuse the second one, which happens to be harmless.
- **Fix:** At the start of the transaction, `SELECT … FOR UPDATE` the draft. Or make the status change a conditional `updateMany({ where: { id, status: 'pending_review', updatedAt } })` with a count check before applying the snapshot.
- **Confidence:** likely.
- **Live check:** With two staff sessions, send `POST /admin/v1/catalog/shadow-drafts/:id/review` with `approve` and `reject` at the same moment (same `expectedUpdatedAt`). Then check that both calls return 200 and `product.title_i18n` holds the proposed value while `status='rejected'`.

### CAT-08: LOW: Storefront robots and sitemap: locale paths, product cap, no shop URLs

- **Where:** `apps/storefront/src/app/robots.ts:10` and `sitemap.ts:88`. Details are under F-015 and F-016 above. There are also no `alternates.languages` (hreflang) in sitemap entries, although plan/10:112 asks for per-locale sitemaps.
- **Failure scenario:**
  - The catalog has more than 100 products, so most PDPs are missing from the sitemap.
  - Shops (`/[locale]/shop/<slug>`) are never listed.
  - Crawlers spend budget on `/en/cart`, `/en/checkout` and `/en/account/*`.
- **Fix:**
  - Disallow `/*/account`, `/*/cart` and `/*/checkout`.
  - Build segmented product sitemaps with `generateSitemaps()` (paged search, or a DB-backed endpoint), add a shops segment, and add hreflang alternates.
  - Add noindex to `account/messages/page.tsx`.
- **Confidence:** sure.
- **Live check:** `curl localhost:3000/robots.txt` and `curl localhost:3000/sitemap.xml | grep -c '/p/'` (expect at most 100 × number of locales).

### CAT-09: LOW: Seller-plane existence leaks and unscoped file keys in bulk import and KYC

- **Where:**
  - `bulk-offer.service.ts:305-313`: `getJob` returns `403 FORBIDDEN` for another seller's job id (same class as F-003).
  - `bulk-offer.service.ts:73`: `dryRun` reads any `fileKey` the caller sends. `commit` also takes any key, and the worker reads it (`bulk-import-processor.ts:66`). Unlike KYC (`kyc.service.ts:98`) and digital files (`digital.service.ts:218`), there is no check that the key starts with `import/<sellerId>/`.
  - Dry-run row errors echo the first column of each row (`sku`).
- **Failure scenario:**
  - A seller who learns another seller's import key (keys carry a ms timestamp plus 4 random bytes, `storage.service.ts:111-113`) can dry-run it and read that seller's SKUs and row count. They can also commit it into their own shop as offers at the other seller's prices.
  - Low chance, but it is the one upload path without a namespace check.
- **Fix:**
  - Check the key prefix against the target seller in `dryRun` and `commit` (staff too: the seller chosen in the body).
  - Return 404 `IMPORT_JOB_NOT_FOUND` in `getJob`.
  - Add `ParseUUIDPipe` on `seller-kyc.controller.ts:89` and `admin-kyc.controller.ts:58`, `:70`. A non-UUID id currently reaches Prisma and becomes a 500.
  - Validate the `status` and `limit` query on `admin-kyc.controller.ts:41-45`: `parseInt` gives `NaN`, and an unknown enum reaches Prisma.
- **Confidence:** sure (code); exploit chance low.
- **Live check:** As seller B, `POST /seller/v1/offers/import/dry-run` with `{ "fileKey": "<seller A's import key>" }` and expect 200 with A's SKUs. `GET /seller/v1/offers/import/<A's jobId>` and expect 403.

### CAT-10: LOW: Shop display-name changes do not refresh the buy box's stored seller name

- **Where:** `seller.service.ts:666-675` (`updateMyShop`) writes neither an outbox row nor a buy box recalculation. `inventory.buybox.winningSellerName` is copied at recalculation time (`recalculate-buybox.ts:95-101`, and the same in `BuyboxService`).
- **Failure scenario:** A seller renames the shop. The PDP and search "Sold by" show the old name until a price or stock change on each variant recalculates it. The search half is the known A8 gap (`FEATURE-INDEX.md:233`, deferred). The stored buy-box copy in the database is not covered by A8.
- **Fix:** When `displayName` changes, write a `seller.profile_updated` seller outbox row and handle it. Either recalculate buy boxes for the seller's variants or join the name at read time instead of storing it.
- **Confidence:** sure.
- **Live check:** Rename a shop that wins a buy box, then `SELECT winning_seller_name FROM inventory.buybox WHERE winning_seller_id=…`.

### CAT-11: LOW: Bulk import worker: retry repeats work, no seller re-check at run time, row errors are hard-coded English

- **Where:**
  - `bulk-import-processor.ts:56-64`: a job in `processing` (worker crashed) is re-run from row 1. Every row then calls `recordOfferPrice` again (`:258`), which may add a duplicate price-history entry. Needs a check of `recordOfferPrice`'s no-change guard.
  - The worker never re-checks `seller.status === 'approved'` (the API checks it at commit: `bulk-offer.service.ts:414-436`). A seller suspended between commit and run still gets offers changed.
  - Row error texts at `:184`, `:189`, `:192`, `:195`, `:202`, `:207` are English strings shown in the seller portal (L1).
  - The worker also writes no audit row per offer. Only `inventory.bulk_import_queued` exists (`bulk-offer.service.ts:274`).
- **Fix:**
  - Re-check the seller at the start of the job.
  - Make price recording a no-op when the price is unchanged (if it is not already).
  - Return error codes plus params and translate them in the seller portal.
- **Confidence:** likely.
- **Live check:** Suspend a seller right after commit (with the worker paused), resume the worker, and check that the offers were updated.

### CAT-12: LOW: Optimistic concurrency checks across catalog and shop are a read-compare-write, not one atomic step

- **Where:**
  - `brand.service.ts:178-183` then `:216`.
  - `category.service.ts:315-318`, `option-type.service.ts:184-187`, `value-set.service.ts:158-160` and `product.service.ts:276-280`: each compares the timestamp of a row read earlier, then writes `where: { id }`.
  - `seller.service.ts:657-666` (shop).
  - In all of them `expectedUpdatedAt` is optional.
  - The one step-wise version already in the codebase is `seller.service.ts:715-723` (`updateMany` with `updatedAt` plus a count check).
- **Failure scenario:** Two staff save the same brand within milliseconds. Both pass the check and the last one silently wins, the lost update that H7 exists to stop. The window is small (one round trip).
- **Fix:** Use `updateMany({ where: { id, updatedAt: new Date(expectedUpdatedAt) } })` and treat a count of 0 as 409, or lock the row with `SELECT … FOR UPDATE` first. Make `expectedUpdatedAt` required on admin and seller edit forms.
- **Confidence:** sure (pattern); impact low.
- **Live check:** Fire two PATCHes on one brand at the same moment with the same `expectedUpdatedAt` and different names. Both return 200.

## Deferred, not flagged

- Search orphan cleanup on full reindex (A7) and `seller.profile_updated` reindex (A8): open in `plan/FEATURE-INDEX.md:233`.
- Brand, category, option-type and value-set renames not reindexing products: documented as "still need a reindex" in plan/11:137. CAT-04 raises merge only, because it changes `brandId`.
- Stale-document age metric and dead-letter queue alerts for indexing: plan/11:138, not built.
- "Popular queries" in autocomplete: plan/11:146, not built.
- KYC kept separate from seller approval: by design (plan/05:24, test 11.5).
