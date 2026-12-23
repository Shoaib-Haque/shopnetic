# 52 — Recommendations v1: suggestion rails from views, orders and searches

Status: **Shipped 2026-12-23** (all batches RC0–RC5 checked on review; by-hand rows open in `Manual_UI_tests.txt` section 31). Owner decisions RC-D1 to RC-D8 taken 2026-12-23; proposals RC-P1 to RC-P16 accepted 2026-12-23 when the owner said "start". RC0 built and checked on review 2026-12-23 (capture, switch, clear history, retention); fix RC-T48 (view source after moving inside the site) checked on review. RC1 built and checked on review 2026-12-23 (hourly lists, nightly pairs, similar products, category flag). RC2 built and checked on review 2026-12-23 (rails and compare API, trending fix); fix RC-T66 (more from this seller) checked on review. RC3 built and checked on review 2026-12-23 (storefront rails, compare table, cart, confirmation, empty states, category and search pages); fix RC-T75 (token refresh in the reco routes) checked on review. RC4 built and checked on review 2026-12-23 (home personal rails, Orders "Buy again"). RC5 built 2026-12-23 (admin Suggestions page, job runs and empty-job issue); checked on review 2026-12-23: E1–E5 and E6 (runs) pass after fix RC-T88 (step labels, checked on review); open by hand: T658 (390 px, dark, faults, offline), the E6 empty-job issue live (needs a list of 100+ rows; covered by tests) and RC-T81 "Recently viewed" 7 for the buyer with views.
Phase: `21` Phase 2b #6 (after digital goods `51`, before seller depth).
Related: `27-merchandising-and-ranking.md` (signals, generators, guardrails; this file is its first real build), `11-search-and-catalog.md`, `28-page-loading-and-rendering.md` (streamed sections, "no data no section"), `29-cart-wishlist-alerts.md`, `30-reporting-and-analytics.md`, `49-platform-campaigns.md` (curated slots stay above automatic rails), `51-digital-goods.md`, `14-caching-strategy.md`, `25-database-conventions.md`, `CODING-RULES.md`.

Shorthand in this file: **RC-D** = owner decision, **RC-P** = Claude's proposal, **RC-T** = technical decision taken by Claude, **RC0…RC5** = build batches. **Rail** = one row of product cards with a title. **Visitor** = one browser, known by our own anonymous id cookie (signed in or not). **Visit** = a visitor's views with no gap longer than 30 minutes. **Paid order** = a seller part with a captured charge (card) or a delivered COD part, the same "paid" moment as reports (`30`). **Shown product** = a product whose buy-box offer is active and in stock, not under review, not suppressed, not hidden by staff.

## 0. Owner decisions (2026-12-23)

| # | Decision |
| --- | --- |
| RC-D1 | **Rails at launch, product page:** "Frequently bought together", "Customers also bought", "Customers who viewed this also viewed", "More from this seller", "Best sellers in <category>", "Compare with similar items", "Recently viewed". |
| RC-D2 | **Rails at launch, other places:** home "Recently viewed", "Inspired by your browsing", "Buy again", "Deals for you", "New in your categories", "Popular near you"; cart "You may also like"; order confirmation "Buyers of these items also got"; empty cart, no search results and 404 "Popular right now"; category page "Best sellers in <category>"; search results "People who searched this also bought"; Orders page "Buy again". |
| RC-D3 | **View tracking is first-party, with no banner.** Everyone gets our own anonymous id cookie; no ads, no third parties (US launch). The privacy notice explains it. The account has a "Personalised suggestions" switch and a "Clear my history" button. |
| RC-D4 | **Home "Trending" shows units sold in the last 7 days** (paid orders), not the number of sellers as today. |
| RC-D5 | **Staff get switches and hide:** turn each rail on or off, hide a product from all suggestions, and look up what a product's suggestions are and why. Every change is audited. No weight tuning in v1. |
| RC-D6 | **Search "also bought" needs search logging** (owner chose it, so searches are logged like views: no personal data, same retention). |
| RC-D7 | **"Popular near you" uses the buyer's state** (from the default address, else the last order's address). Guests and visitors without an address do not see it. |
| RC-D8 | **"Compare with similar items" is a table** of up to 4 products: this one and 3 similar ones, with price, rating, delivery and the main attributes side by side. |

## 1. Claude's proposals (RC-P, waiting for the owner's yes)

| # | Proposal | Why |
| --- | --- | --- |
| RC-P1 | **Raw views and searches are kept 180 days,** then deleted by a daily job. Rollups (counts per product and day) are kept 2 years. | Enough for nightly "also viewed" and seasonal best sellers; small table; less personal data kept. |
| RC-P2 | **The anonymous id cookie `sn_vid`** lives 1 year, HTTP-only, SameSite=Lax, is a random id (not the account id), and is linked to the account when the visitor signs in. Signing out keeps the cookie; "Clear my history" makes a new one. | First-party, no fingerprinting; merges a guest's history into the account like the cart does (`29`). |
| RC-P3 | **A view counts when the product page is open for 2 seconds** and the tab is visible; the same product by the same visitor counts once per 30 minutes. Bots (known user agents, no JavaScript, more than 120 views an hour) are not counted. | Stops reloads, prefetch and crawlers from making fake "also viewed". |
| RC-P4 | **"Personalised suggestions" off** means: views and searches of this visitor are not stored, recently viewed is hidden, personal home rails are replaced by the same rails everyone gets. The setting follows the account; for guests it is a cookie set from the privacy notice link. | One clear switch; honours `27` section 8 "personalization off-switch". |
| RC-P5 | **Minimum evidence before a pair is shown:** "bought together" and "also bought" need at least 2 different buyers; "also viewed" at least 3 different visitors; "searched this also bought" at least 3 buyers. Below that the rail uses its fallback (RC-T22) or is not shown. | A pair seen once is noise and can leak what one person bought. |
| RC-P6 | **Each rail shows 4 to 12 products,** at most 3 from one seller (not for More from this seller, Recently viewed and Buy again: one seller by design or the buyer's own history; owner 2026-12-23), never the product of the page, never the same product twice on one page (the higher rail keeps it), never an item already in the cart (cart and PDP rails). Fewer than 4 → the rail is not shown. | `27` section 8 guardrails; a rail of 1–2 cards looks broken. |
| RC-P7 | **Digital items take part like any product,** except: "Buy again" leaves out a file or key the buyer still owns (`51` B7), and "Popular near you" counts them by the billing state. | Same buying flow; owning a file twice makes no sense. |
| RC-P8 | **Products that are adult or restricted (category flag) never appear in automatic rails.** Restricted brands follow the existing brand rule. | Safety floor before any learning. |
| RC-P9 | **Refresh:** best sellers, trending and "popular near you" every hour; "bought together", "also bought", "also viewed", "searched also bought", "compare" every night at 03:30 UTC; recently viewed is live. A product that becomes not shown drops out at once (filter at read time). | Matches `27` section 7 cadence; stock and suppression must never wait for the night. |
| RC-P10 | **Rails are served from our own tables, not from search.** The API returns product ids in order; the cards come from the search index in one batch call (no new card code). | Fast and simple, one card look everywhere. |
| RC-P11 | **Curated slots (`49`) stay above automatic rails** on the home page. A product in a curated rail is not repeated in an automatic rail below it. | Admin choices win; RC-P6 "no repeats". |
| RC-P12 | **"Deals for you" and "New in your categories" use the visitor's top 3 categories** (views count 1, add to cart 3, purchase 5, last 60 days, newer counts more). With no history they are not shown. | Simple, explainable affinity (`27` `for_you` v1). |
| RC-P13 | **Search terms are stored normalised** (lower case, trimmed, at most 100 characters, email addresses and long digit runs removed) with the visitor id, never with the account id. | Search text can hold personal data. |
| RC-P14 | **No A/B framework in v1.** Each rail logs which products it showed and which were clicked (impression and click events), so v2 can measure. | `27` "capture everything, decide later" without building experiments now. |
| RC-P15 | **Seller traffic reports are not part of this phase** but use the same view table (seller depth, `21` #7). | One view log, two uses. |
| RC-P16 | **Staff lookup "Why is this suggested?"** shows for a product each rail's top 12 with the reason (for example "bought together by 7 buyers", "best seller in Shoes, 31 units in 30 days") and the fallback used. | RC-D5; makes support questions answerable. |

## 2. Where we start (read in the code, 2026-12-23)

- **No view, click or search tracking** of any kind. No cookie or consent layer. The privacy notice link exists in the footer (`common.footer.privacy`).
- **PDP** has one streamed rail, `RelatedRail` (`apps/storefront/src/features/catalog/pdp/related-rail.tsx`): "More in <category>" = a search for the leaf category. It is the only "related" section.
- **Home** (`app/[locale]/(public)/page.tsx`) shows curated slot rails (`49`) and three automatic rails from `GET /catalog/v1/merchandising/rails` (`storefront.service.ts getMerchandisingRails`): New arrivals (`newest`), Deals (`price_asc` + in stock, not real deals), Trending (`best_selling`, which sorts by **`sellerCount`**, not sales).
- **Search index** (`searchDocumentSchema`) has product, category path, brand, attributes, buy-box price and seller, rating, stock, `isDigital`, `createdAt` — enough to draw any card. It has no sales count.
- **Orders** keep `orders.order_line` per seller part with `qty`, product and variant; `orders.order.shipping_address` (JSON, has the state); paid moment is in `payment.capture` / COD hand-in (same rule as `30`).
- **Workers** run repeat jobs in `apps/workers/src/main.ts` (cron patterns, UTC). Report rollups (`30`) already compute paid units per product per day; RC reuses that rule, not the tables (they are per seller and finance-shaped).
- **Prisma** schemas: identity … digital; the newest migration is `20270124120000_digital_dg4_file_deleted`.

## 3. Worked example

A guest opens "Air Zoom Road Running Shoes" for 5 seconds. The browser sends one `pdp_view` with the product id; the BFF adds the `sn_vid` cookie (made now) and stores the view. "Recently viewed" now has the shoes.

The guest views two running shirts in the same visit, then signs in as Jane. The three views move to Jane's account. Jane buys the shoes and a pair of socks in one order; it is paid at pickup.

At 03:30 UTC the night job counts: shoes + socks bought together by 4 buyers (Jane and 3 others) → shoes' "Frequently bought together" shows the socks. Shoes and the two shirts were viewed in the same visit by 5 visitors → "Customers who viewed this also viewed" shows the shirts. The hourly job adds the shoes to "Best sellers in Running shoes" and to "Popular near you" for California.

Next day Jane's home shows "Recently viewed" (shoes, shirts), "Inspired by your browsing" (best of Running), "Buy again" (socks and shoes; a sofa would be left out, its category is marked one-time, RC-T30), "New in your categories" and "Deals for you" for Running. If staff hide the socks, they vanish from every rail at the next page load.

## 4. Technical design (RC-T, taken by Claude)

### 4.1 The main choice

Precomputed pair and list tables in a new `reco` schema, filled by worker jobs, read by one API that returns ordered product ids per rail; the storefront draws cards from the search index. No runtime ML, no new search engine features.

### 4.2 Data (expand-only migrations, dated after `20270124120000`; new schema `reco` added to `schemas`)

- **RC-T1** `reco.visitor`: `id` (uuid, the `sn_vid` value), `account_id` (nullable, set at sign-in), `personalised` (bool, default true), `created_at`, `last_seen_at`. One account can have several visitors (devices).
- **RC-T2** `reco.product_view`: `id`, `visitor_id`, `product_id`, `visit_id` (uuid made by the API from the 30-minute rule), `source` (`direct`, `search`, `rail:<rail>`, `category`, `campaign`, `other`), `created_at`. Index (`visitor_id`, `created_at desc`), (`product_id`, `created_at`), (`visit_id`). Partition-ready by day; v1 is one table plus the 180-day delete job.
- **RC-T3** `reco.search_event`: `id`, `visitor_id`, `visit_id`, `term_norm` (RC-P13), `result_count`, `created_at`. A purchase within the same visit links back through `visit_id`.
- **RC-T4** `reco.rail_event`: `id`, `visitor_id`, `rail`, `surface` (`pdp`, `home`, `cart`, `confirmation`, `category`, `search`, `empty`, `orders`), `kind` (`impression`, `click`), `product_ids` (uuid[] for impression; one for click), `created_at`. Kept 180 days. For v2 measurement only (RC-P14).
- **RC-T5** `reco.product_pair`: `product_id`, `related_product_id`, `kind` (`bought_together`, `also_bought`, `also_viewed`, `searched_bought` uses RC-T7), `score` (numeric), `evidence` (int: distinct buyers or visitors), `computed_at`. Primary key (`product_id`, `kind`, `related_product_id`). Rewritten per kind by the night job in one transaction (delete + insert per kind).
- **RC-T6** `reco.product_list`: `list` (`trending_7d`, `best_category_30d`, `top_state_30d`, `popular_now`), `scope` (`global`, a category id, or a US state code), `product_id`, `rank`, `score`, `computed_at`. Primary key (`list`, `scope`, `product_id`).
- **RC-T7** `reco.term_product`: `term_norm`, `product_id`, `score`, `evidence`, `computed_at` (search → purchase in the same visit).
- **RC-T8** `reco.similar_product`: `product_id`, `similar_product_id`, `score`, `computed_at` — for "Compare with similar items" (RC-T24).
- **RC-T9** `reco.rail_setting`: `rail` (enum of all rails), `enabled`, `updated_at`, `updated_by`. Seeded all on.
- **RC-T10** `reco.hidden_product`: `product_id`, `note` (required, 3–500), `hidden_by`, `hidden_at`. Unhide deletes the row; both are audited.
- **RC-T11** `reco.affinity` is not stored; the API computes the top 3 categories from the last 60 days of views, cart adds and purchases at read time (indexed, small) and caches 10 minutes per visitor in Redis.

### 4.3 Capture

- **RC-T12** BFF route `POST /api/events` (storefront) takes a batch of up to 20 events (`pdp_view`, `search`, `rail_impression`, `rail_click`), validated with a Zod schema in `@shopnetic/contracts` (`recoEventBatchSchema`). It sets `sn_vid` if missing (RC-P2) and forwards to `POST /reco/v1/events` with the visitor id and, if signed in, the account. Rate limit 60 batches a minute per visitor; 202 with no body. Never blocks the page: the browser sends with `navigator.sendBeacon`, falling back to `fetch(..., { keepalive: true })`; failures are dropped silently.
- **RC-T13** The API drops events when the visitor's `personalised` is false (RC-P4), when the user agent is a known bot, or when the visitor passed 120 views in the last hour (RC-P3). It keeps one `pdp_view` per visitor and product per 30 minutes.
- **RC-T14** Sign-in links: the auth BFF, after a buyer signs in, calls `POST /reco/v1/visitor/link` with `sn_vid`; the API sets `account_id`. Account settings change `personalised` for every visitor of the account. "Clear my history" deletes the account's views, searches and rail events, unlinks its visitors and sets a new `sn_vid`.
- **RC-T15** Account deletion and anonymisation (`43` BM3) delete the account's `reco` rows in the same job.
- **RC-T16** Privacy notice page gets a "Suggestions and your history" section (next-intl), with the guest switch (RC-P4).

### 4.4 Jobs (apps/workers, BullMQ repeat jobs, UTC)

- **RC-T17** `reco-hourly` (`10 * * * *`): `trending_7d` (paid units last 7 days, global), `best_category_30d` per leaf and per parent category (units last 30 days), `top_state_30d` per state (paid units of orders whose address state is that state), `popular_now` (units last 48 hours, global, falls back to `trending_7d`). Uses the paid rule of `30` (capture or COD hand-in), minus refunded units.
- **RC-T18** `reco-nightly` (`30 3 * * *`): `bought_together` (pairs in the same order, distinct buyers), `also_bought` (pairs bought by the same buyer within 90 days in different orders), `also_viewed` (pairs viewed in the same visit, last 90 days, lift-adjusted: score = co-visits / sqrt(visits(A) × visits(B))), `term_product` (search term → product bought in the same visit, last 90 days), `similar_product` (RC-T24). Each kind is rewritten in its own transaction; a failure leaves yesterday's rows.
- **RC-T19** `reco-retention` (`50 3 * * *`): deletes `product_view`, `search_event`, `rail_event` older than 180 days, in batches of 5,000.
- **RC-T20** Each job logs counts (pairs written, lists written, time) with the correlation id; a job that writes 0 rows for a kind when yesterday had more than 100 raises an admin issue (reuse the reconciliation issue list pattern of `44`).
- **RC-T21** A script `pnpm --filter @shopnetic/workers reco:run -- --job=hourly|nightly` runs a job once (dev and review), like `report:rebuild`.

### 4.5 Reading (API `GET /reco/v1/rails`)

- **RC-T22** One endpoint: `GET /reco/v1/rails?surface=pdp&productId=…` (or `surface=home|cart|confirmation|category&categoryId=…|search&q=…|empty|orders&orderNumber=…`). The response is `{ data: { rails: [{ rail, titleKey, titleParams, productIds, reason }] } }` in display order. Each rail has a fallback chain, applied when it has fewer than 4 shown products:
  - bought together → also bought → (not shown)
  - also bought → also viewed → best in category
  - also viewed → similar (RC-T24) → best in category
  - searched also bought → (not shown)
  - more from this seller → (not shown)
  - best in category → best in parent category → (not shown)
  - inspired by your browsing → (not shown without history)
  - popular near you → (not shown without a state)
  - cart "you may also like" → bought together of cart items → also bought → popular now
  - confirmation → bought together of the order's items → also bought → (not shown)
  - empty states → popular now → trending 7d
- **RC-T23** Filtering at read time (RC-P6, RC-P8, RC-P9): shown products only, not hidden, not the page's product, not in the cart (cart/PDP), max 3 per seller, no repeats across rails of one response (higher rail wins), 4–12 per rail, rail switched off → left out. The API checks shown-ness in one query against inventory/catalog, not against the search index.
- **RC-T24** Similar products (compare and fallback): same leaf category, price within ±30 %, score = shared attribute values × 2 + same brand + rating closeness; at most 3 kept for the table, 12 for fallbacks.
- **RC-T25** Recently viewed: last 20 distinct products of the visitor (and its account's other visitors), newest first, shown products only. Not cached.
- **RC-T26** Caching: rails without personal data (PDP pairs, best sellers, compare, popular) cached in Redis 10 minutes per (surface, product or scope) and invalidated by the hourly/nightly job and by hide/unhide; personal rails not cached beyond the 10-minute affinity cache. HTTP `Cache-Control: private, no-store` for every response that used the visitor.
- **RC-T27** Compare table data: `GET /reco/v1/compare?productId=…` returns up to 4 products with price, rating, rating count, delivery promise (`50` zone delivery days for the visitor's state, else "varies"), and the leaf category's comparable attributes (category options with `informational` or `variant_axis` set, first 6).
- **RC-T28** Card data: the storefront calls the existing search API with `ids=[…]` (new `ids` filter on `searchQueryRequestSchema`, max 60) once per page and keeps the API's order.
- **RC-T29** Trending fix (RC-D4): `getMerchandisingRails().trending` reads `reco.product_list` `trending_7d`; with fewer than 4 shown products it falls back to newest. The search sort `best_selling` stays as it is (documented as "most sellers" in `11`) until search gets a sales field (later).
- **RC-T30** "Buy again": products the account bought in paid, not fully refunded lines, newest purchase first, shown products only; leaves out digital items still owned (RC-P7) and products whose category is marked "one-time" (new category flag `repeat_purchase`, default true; admin can set it to false, for example for furniture or electronics). Orders page shows a "Buy again" button per line and a rail at the top.

### 4.6 Storefront surfaces

- **RC-T31** Each rail is a streamed server section (`28`): `<Suspense fallback={<RailSkeleton/>}>` with the rail fetched on the server with the visitor cookie forwarded; an error or empty result renders nothing (no error box for a rail). The page never waits for rails.
- **RC-T32** PDP order (top to bottom, after the buy box and details): Frequently bought together (with "Add both to cart" for 2 items, double-click guard), Compare with similar items (table, horizontal scroll on phones), Customers also bought, Customers who viewed this also viewed, More from this seller, Best sellers in <category>, Recently viewed. The existing "More in <category>" rail is replaced by "Best sellers in <category>" with its fallback.
- **RC-T33** Home order: curated hero and curated rails (`49`), Recently viewed, Inspired by your browsing, Buy again, Deals for you, New in your categories, Popular near you, then New arrivals, Deals, Trending (fixed). Guests see Recently viewed (cookie), Trending, New arrivals, Deals.
- **RC-T34** Category page: "Best sellers in <category>" rail above the product grid (below a curated category banner). Search results: "People who searched this also bought" under the first 12 results, only on page 1 with a query. Empty cart, zero search results, 404: "Popular right now". Cart: "You may also like" under the lines. Order confirmation: "Buyers of these items also got" at the bottom.
- **RC-T35** Rail impressions are sent when a rail is 50 % visible for 1 second (IntersectionObserver, once per page view); clicks when a card in a rail is opened. Both go through `/api/events` (RC-T12).
- **RC-T36** Account → "Privacy and suggestions": the switch (RC-P4) and "Clear my history" (confirm dialog, double-click guard, success toast). Offline → the switch and the button are off with the `errors.offline` line.
- **RC-T37** All titles and reasons through next-intl (`common.reco.*`); `titleParams` carry the category name, seller name or state.

### 4.7 Admin

- **RC-T38** Admin page "Suggestions" (permission `reco:manage`, new; given to ADMIN and SUPER_ADMIN): rail switches (one row per rail, optimistic `expectedUpdatedAt`, audited), hidden products (search a product, hide with a note, unhide; list with who and when; audited, deep link `?target=`), and "Why is this suggested?" (pick a product, see each rail's list with reasons and fallback, RC-P16). Last job runs with counts (RC-T20).
- **RC-T39** Permission `reco:read` for the lookup only (SERVICE_ADMIN gets it).

### 4.8 Contracts and permissions

- **RC-T40** `packages/contracts/src/reco.ts`: event batch, rail enum, surface enum, rails response, compare response, admin settings and hidden-product DTOs. `packages/auth`: `RECO_MANAGE`, `RECO_READ`. `packages/events`: `reco.product_hidden`, `reco.product_unhidden` (outbox, for cache invalidation).

## 5. Batches

| Batch | What | Done when |
| --- | --- | --- |
| RC0 | Schema `reco` and migrations (RC-T1–T10), contracts and permissions (RC-T40), `sn_vid` cookie and `POST /api/events` → `POST /reco/v1/events` with filters (RC-T12, T13), sign-in link and settings (RC-T14), deletion hook (RC-T15), retention job (RC-T19), privacy notice section and account switch + clear history (RC-T16, T36). No rails yet. | Views and searches are stored on review for a guest and a signed-in buyer; switch off stores nothing; clear history empties; deletion test passes. |
| RC1 | Jobs `reco-hourly` and `reco-nightly` (RC-T17, T18, T20, T21), similar products (RC-T24), `buy again` category flag (RC-T30 data part). | On review the jobs write lists and pairs from the existing orders and new views; counts logged; `reco:run` works. |
| RC2 | API `GET /reco/v1/rails`, `GET /reco/v1/compare`, fallbacks and filters (RC-T22, T23, T25–T28), search `ids` filter, trending fix (RC-T29). | Integration tests for every rail, fallback and filter; trending shows real sales on review. |
| RC3 | Storefront PDP rails and compare table, cart, order confirmation, empty states, category page, search page (RC-T31, T32, T34, T35, T37). | UI tests groups A–C pass on review. |
| RC4 | Home personal rails and recently viewed, Orders page "Buy again", popular near you (RC-T33, T30 UI). | UI tests group D passes on review. |
| RC5 | Admin "Suggestions" page (RC-T38, T39), job health issue (RC-T20), full re-test incl. 390 px and dark mode, resiliency group F. | Groups E and F pass; FEATURE-INDEX row Shipped. |

Each batch: code + tests + typecheck + lint + docs (this file, FEATURE-INDEX, `Manual_UI_tests.txt` / `41` rows) in the same change. Integration tests only on a scratch DB. Agents suggest a commit message and stop.

### RC0 as built (2026-12-23)

Changes from the design above, all for privacy or simpler code:

- **RC-T41 Cookie holds a token, not the id.** `sn_vid` is 32 random bytes (base64url); `reco.visitor.token_hash` keeps only its SHA-256, like the guest cart token. RC-T1 "`id` = the `sn_vid` value" is replaced by this.
- **RC-T42 Sign-out drops the cookie** (changes RC-P2 "signing out keeps the cookie"), so the next person on a shared computer starts with no history. Sign-in links the browser's guest history to the account (`POST /reco/v1/visitor/link` from the login BFF). A cookie already linked to another account is not reused: the API answers `rotate` and the BFF makes a fresh cookie; nothing is stored for that batch.
- **RC-T43 The account switch** is a new table `reco.account_pref` (no row = on). Turning it on or off also sets every visitor row of the account; a browser linked later takes the account's value. A guest's switch lives on its visitor row (`GET/PUT /reco/v1/visitor/settings`).
- **RC-T44 Visit id** is kept on the visitor row (`current_visit_id`, `last_seen_at`) and the row is locked per batch (`FOR UPDATE`), so two beacons at once store one view and one visit.
- **RC-T45 One search row per term and visit** (the search page renders more than once). A view is stored only after 2 seconds visible (client) and once per product per 30 minutes (API). Bots: known words in the user agent or no user agent; more than 120 views an hour stops storing for that hour.
- **RC-T46 Permissions and outbox events move to RC5** with the admin page that uses them (nothing reads them before). Rails response contracts come in RC2.
- **RC-T47 Privacy page** is a sub-page `/[locale]/privacy/suggestions` ("Suggestions and your history", linked from the footer) with the switch; the full privacy notice is still launch work (`21`). The account page is `/[locale]/account/privacy` ("Privacy and suggestions", linked from the account page).

What was built:

- **DB:** migration `20270125100000_reco_rc0_schema`: schema `reco`, enums, all tables of section 4.2 plus `account_pref`; `rail_setting` gets one row per rail, all on.
- **Contracts** `packages/contracts/src/reco.ts`: rail, surface and view-source enums, the four events and the batch (max 20), settings, clear-history result, `normaliseSearchTerm` (RC-P13).
- **API** `apps/api/src/reco/`: `POST /reco/v1/events` (guest or buyer, `x-visitor-token`, 120 a minute per address, 202), `POST /reco/v1/visitor/link`, `GET/PUT /reco/v1/visitor/settings`, `GET/PUT /reco/v1/me/settings`, `POST /reco/v1/me/history/clear`. All `no-store`.
- **Account deletion:** `clearBuyerData` (`packages/payments`) deletes the account's visitor rows (views, searches and rail events go with them) and its switch.
- **Workers:** `reco-retention` daily 03:50 UTC: views, searches and rail events older than 180 days in batches of 5,000, then guest visitors not seen for 180 days.
- **Storefront:** `/api/events` BFF (always 202, makes `sn_vid`, passes the access token without refreshing it), `/api/reco/settings`, `/api/reco/history/clear` (drops the cookie on success); login links, logout drops the cookie; `PdpViewTracker` on the product page, `SearchTracker` on page 1 of a search; `SuggestionsSettings` (switch, "Clear my history" with confirm, double-click guard, offline line) on both pages.
- **Tests:** contracts `reco.test.ts` (7); API `reco.http.test.ts` (7) and `reco-rc0.integration.test.ts` (11, scratch DB); workers `reco-retention.integration.test.ts` (1); storefront `events-route.test.ts` (7) and `reco-client.test.tsx` (9). The HTTP test helper now takes extra headers and lets a test reuse the app's own `JwksService`.

To check on review (after the owner's refresh: `prisma migrate deploy`, restart API, workers and storefront): group C below.

**RC0 checked on review 2026-12-23** (commit `62c68a3c`, migration applied, seeded buyer in Browser 2; screenshots `tmp/reco/rc0/review/`):

- C1 passed: a view is stored after 2 seconds, linked to the signed-in buyer; a reload within 30 minutes stores nothing; only the 64-character token hash is kept.
- C2 passed: sign-out dropped the cookie (the next view made a new guest visitor); signing in again linked that guest visitor to the account.
- C3 passed: switch off (double click = one save, "off" toast) → a product view stored nothing; on again → stored.
- C4 passed: "Clear my history" asked once, one request on a double click, "Your history is cleared."; visitors, views and searches 0; the switch stayed on.
- C5 passed: footer link → "Suggestions and your history" with the guest wording.
- RC-P13 passed: a search with an email and a card number was stored as "headphones"; same term in the same visit kept once; views and the search share one visit id.
- F3 passed (offline simulated in the page): offline at load → offline message with Try again; offline after load → offline line, switch and "Clear my history" off.
- **Finding, fixed (RC-T48 below, checked on review):** a product opened from search results was stored with source `direct`. Next.js moves between pages without a reload, so `document.referrer` still pointed at the tab's first page. **RC-T48:** the public layout notes every path change (`NavHistory`, `nav-history.ts`); the view source reads the previous in-site path, else the referrer. Test added.
- RC-T48 checked on review 2026-12-23 (commit `7ce90836`): a product opened from search results is stored as `search`, one opened from a category page as `category`.
- Not run live: server faults on `/reco/v1/events` and the settings routes (covered by unit tests: always 202, error with Try again).

### RC1 as built (2026-12-23)

Changes from the design above:

- **RC-T49 Lists read the report table.** `trending_7d`, `popular_now` and `best_category_30d` sum `report.daily_product` (units minus refunded units, paid date, UTC days), which the reports job refreshes every 15 minutes. This reuses the paid rule and every refund case of `30` (returns, boxes, digital units) instead of copying them. `popular_now` is today and yesterday (UTC), so 24 to 48 hours. `top_state_30d` needs the order address, which the report table does not have: it reads paid parts directly (capture, COD hand-in, or a wallet-paid COD part, the same three paid moments as `30`), refunds not taken off.
- **RC-T50 Weak pairs are not stored.** RC-P5's minimum (2 buyers, 3 viewers, 3 buyers per search term) is applied when writing, so a pair seen by one person is never in the database. A person is the account when the visitor is linked, else the visitor.
- **RC-T51 Windows:** orders of the last 365 days for `bought_together` and `also_bought` (`also_bought` = 2 orders of one buyer at most 90 days apart); views and searches of the last 90 days. A search "leads to" a purchase when the same account placed the order after the search and no later than 30 minutes after the visit's last event. $0 replacement lines are not purchases.
- **RC-T52 Kept per product:** 30 related products per pair kind, 30 products per search term, 12 similar products; 100 products in a global list and 50 per category or state. Only active, not deleted products are written. A category list counts a product for its own category and every parent (ltree path); a category without a path still gets its own list.
- **RC-T53 Similar products** (RC-T24): price = the lowest buybox price of the product's variants; shared attribute values = option values its variants share.
- **RC-T54 Failure:** each kind is deleted and written in one transaction; a failed kind keeps its old rows, the others still run, and the job logs a warning per failed kind. The admin issue for an empty kind (RC-T20) stays in RC5.

What was built:

- **DB:** migration `20270125110000_reco_rc1_repeat_purchase`: `catalog.category.repeat_purchase` (default true). The admin switch comes with "Buy again" (RC4).
- **Workers** `apps/workers/src/reco/`: `reco-lists.ts` (`reco-hourly`, `10 * * * *` UTC), `reco-pairs.ts` (`reco-nightly`, `30 3 * * *` UTC), shared SQL in `reco-sql.ts`; both registered in `main.ts` with counts and a correlation id in the log. `pnpm --filter @shopnetic/workers reco:run -- --job=hourly|nightly` runs one once.
- **Tests:** `reco-jobs.integration.test.ts` (5, scratch DB): lists with refunds and state, unpaid orders left out, parent categories, pair minimums, the 90-day gap, lift score, search term in the same visit only, similar products in category and price band, the CLI arguments, the category flag default.

To check on review (after the owner's refresh: `prisma migrate deploy`, restart workers): run `reco:run -- --job=hourly` and `--job=nightly`; the log shows counts; `reco.product_list` holds trending, category and state lists from the existing paid orders; pairs appear only where 2 or more buyers (3 viewers) agree; `similar_product` rows stay in one category and price band.

**RC1 checked on review 2026-12-23** (commit `122a7f62`, migration applied, workers restarted):

- Schedulers registered: `reco-hourly` `10 * * * *` UTC, `reco-nightly` `30 3 * * *` UTC (next to `reco-retention` `50 3 * * *`).
- `reco:run -- --job=hourly` logged its correlation id and counts: trending 4, popular now 2, category 11, state 9 (CA, PA, TX, WA). Trending equals units minus refunded units in `report.daily_product` for the last 7 days, product by product (classic-cotton-tee 13 first). No inactive or deleted product in any list.
- `reco:run -- --job=nightly`: 0 failures; similar products 39, none across categories. Bought together, also bought, also viewed and search terms wrote 0, which is right: on review no pair has more than 1 buyer and only 1 person has views (RC-P5 minimum). The integration test covers pairs above the minimum.

### RC5 as built (2026-12-23)

Changes from the design above:

- **RC-T82 Job runs are stored** in a new table `reco.job_run` (job, start, end, rows written per kind as JSON, failed kinds, correlation id), written by the scheduled jobs and by `reco:run`. It feeds "Last job runs" and the empty-kind check.
- **RC-T85 Empty-kind issue (RC-T20):** after a run, a kind that wrote 0 rows while the same job's run 20 to 48 hours earlier wrote **100 or more** (not "more than 100": a global list holds at most 100) raises one `reco_job_empty` issue on the reconciliation list per job, kind and UTC day (`our_ref` = `job:kind:day`). The counts go in the note, not in the amount columns (they are not money). Staff resolve it there.
- **RC-T83 No outbox events** (changes RC-T40): hiding, unhiding and switching bump `reco:cache:v` directly in the API, which owns the cache. Events would have had no reader. The rails read switches and hidden products on every request anyway, so a change shows at the **next page load** (E1, E2 no longer wait up to 10 minutes).
- **RC-T84 "Why is this suggested?"** works out the product page rails as a buyer with no history (no Recently viewed), from the same lists, filters and assembly code buyers get (`explainRails` now backs `assembleRails`). Per rail: every step with "in the list" and "usable" (up to 12), the step used (own list or fallback), and per product the number behind the reason: buyers (bought together, also bought), visitors (also viewed) or units in 30 days (best in category). A switched-off rail is worked out on its own so it takes no products from the rails below. A hidden product can be looked up (a banner says it is hidden).
- **RC-T86 Permissions:** `reco:read` (Service Admin, Admin, Super Admin) opens the page and every read; `reco:manage` (Admin, Super Admin) switches rails, hides and unhides. A Service Admin sees the switches greyed out and no hide form. The review DB gets both with `db:seed`.
- **RC-T87 Audit:** `reco.rail_switched` (target `reco_rail`, links to the Suggestions page), `reco.product_hidden` / `reco.product_unhidden` (target `product`, links to the product). A stale switch (H7) → 409 "Someone else changed this switch", and the list reloads.
- **RC-T88 Step labels (fix after the review check, 2026-12-23):** in "Why is this suggested?" each step was named with the rail's words, so a fallback step "best sellers in {category}" under "Also bought" had no category (raw key `suggestions.source.best_in_category` on screen) and the parent step under "Best sellers in the category" named the leaf category. Each lookup step now carries its own `titleParams` (the rail's plus the step's), and the page names each step with them.

What was built:

- **DB:** migrations `20270125120000_reco_rc5_issue_kind` (`reco_job_empty`) and `20270125120100_reco_rc5_job_run`.
- **Auth:** `RECO_MANAGE`, `RECO_READ`; `plan/03` matrix rows.
- **Contracts:** admin settings, hidden products (note 3–500, pages of 50), lookup and job runs DTOs; error `RECO_ALREADY_HIDDEN`; issue kind `reco_job_empty`.
- **API:** `AdminRecoController` (`/admin/v1/reco/settings`, `settings/:rail`, `hidden`, `hidden/:productId`, `lookup`, `job-runs`), `RecoAdminService`, `RecoRailsService.lookup`.
- **Workers:** `reco-job-run.ts` (`recordRecoJobRun`), used by `reco-hourly`, `reco-nightly` and `reco:run`.
- **Admin:** nav "Suggestions" (Marketing, after Slots), page `/suggestions` with four sections: "Why is this suggested?", Hidden products (product search, note, hide, list with who and when, Show again, `?target=<productId>` pins and tints the row), Rail switches, Last job runs (rows per kind, failed kinds, open issues with a link to the reconciliation list for `payment:reconcile`). Reconciliation copy for the new kind; audit log target type `reco_rail`.
- **Tests:** API `reco-admin.http.test.ts` (11: who may read and change, bad input), `reco-rc2.integration.test.ts` +5 (switch with 409 and audit, hide/unhide/409/404 with rails and audit, paging, lookup steps/evidence/switched-off, job runs); workers `reco-jobs.integration.test.ts` +1 (runs stored, issue once a day, too-recent run ignored); admin `suggestions.test.tsx` (17).

To check on review (after the owner's refresh: `prisma migrate deploy`, `db:seed`, restart API, workers and admin; staff sign in again to get the new permissions): group E with the seeded admin and service admin, then the group F rows for RC3–RC5 (F4: 390 px and dark mode on the admin page).

### RC4 as built (2026-12-23)

Changes from the design above:

- **RC-T76 Home personal rails load in the browser** (same reason as RC-T67) as one band between the curated rails and New arrivals / Deals / Trending, through `GET /api/reco/rails?surface=home`. No history, the switch off or a failure → no band at all. Only a signed-in buyer gets a skeleton (a guest usually has nothing to show).
- **RC-T77 No repeats (D5):** the personal rails get the curated rails' products as `exclude`; New arrivals, Deals and Trending drop curated products on the server. A product may still appear both in a personal rail and in a general rail below (they load separately; the personal ones are the buyer's own).
- **RC-T78 Band colours:** the bands alternate as before; the personal band takes the colour opposite to the first general band, so with curated rails above it can match the last curated band.
- **RC-T79 Orders:** "Buy again" (the API's `orders` surface, RC-T30 rules) sits above the orders on Account → Orders, each card with "Add to cart". The order page has a "Buy again" button on each line of a physical parcel: it adds one of the same offer, as the buyer chose it (no one-time filter); downloads and keys have none (they stay in My downloads).
- **RC-T80 Add to cart outcomes:** an offer no longer sold, out of stock or from a seller who is no longer active says "This item is no longer available."; anything else "Could not add this to your cart. Please try again." (used by "Buy again", the cart's "You may also like" and "Add both").

What was built:

- **Storefront:** `HomePersonalRails`, `OrdersBuyAgain`, `LineBuyAgainButton`, `RailAddButton` (shared by the cart and Orders rails); `ProductRailFrame` now also draws the home `band` style (the server `ProductRail` uses it too); `ClientRecoRails` and `RecoRailView` take `variant` and a `wrap` frame; `addOfferToCart` returns `added | gone | failed`. Copy `common.reco.rails.gone`, `buyAgainLine`, `common.reco.together.gone`.
- **API:** no change (the home and orders surfaces came with RC2).
- **Tests:** `rc4-client.test.tsx` (6: home band order and exclude, no band and skeleton rules, Orders rail, line button double click, gone / failed / offline, add outcomes).

To check on review (after the owner's refresh: restart the storefront): group D with the seeded buyer.

- **RC-T81 No seller cap on own-history rails** (owner 2026-12-23): `UNCAPPED_RAILS` in `reco-rails.service.ts` = More from this seller, Recently viewed, Buy again. Integration test: 5 viewed products of one seller all show.

**RC4 checked on review 2026-12-23** (commit `91a9afb0`, storefront restarted; seeded buyer signed in in the test browser):

- **Home (signed in):** one personal band right after the department tiles (review has no curated rails), on the plain background, then Trending (tonal), Top Deals, New Arrivals: colours alternate. It holds "Recently viewed" (5) and "New in your categories" (7). "Buy again", "Inspired by your browsing", "Deals for you" and "Popular near you" have fewer than 4 usable products on review and are left out, as designed.
- **Seller cap in "Recently viewed":** 7 products were viewed; thinkpad-x1-carbon and fx-max-sku are left out because three Shopnetic Retail cards are already there (RC-P6 applies to every rail). Open question for the owner, see below.
- **Switch off** (Account → Privacy and suggestions) → the personal band is gone, the three general rails stay; switched back on afterwards.
- **Guest:** `GET /api/reco/rails?surface=home` and `surface=orders` without cookies → no rails (no band).
- **Account → Orders:** no "Buy again" rail (only 3 physical products qualify). **Order SN-261222-KH4GHT** (one key part, one physical part): only the physical item (Air Zoom shoes) has "Buy again"; a double click → one add, cart 0 → 1, "Added to your cart"; the line was removed again.
- Not seen live: curated rails (none on review, D5 by unit test), "Popular near you" (D4, API by RC2 integration tests).
- Review data changed: the buyer's suggestions switch turned off and on again (now on); one cart line added and removed (cart empty).
- **Owner decision 2026-12-23:** "Recently viewed" and "Buy again" skip the 3-per-seller cap, like "More from this seller" (RC-T81).

### RC3 as built (2026-12-23)

Changes from the design above:

- **RC-T67 Personal rails load in the browser.** The buyer's access cookie (`sn_at`) is sent only to `/api` routes, and the API rightly ignores a visitor cookie that belongs to an account unless the request carries that account's token (shared computers, RC-T14). So a server page cannot show a signed-in buyer's history. The rails that are the same for everyone stream from the server as RC-T31 says (product page pairs, more from this seller, best sellers, category, searched-this-also-bought, popular right now) and send no cookie at all. "Recently viewed" on the product page, the compare table (its delivery row needs the buyer's address), the cart and the order confirmation load in the browser through two new BFF routes, `GET /api/reco/rails` and `GET /api/reco/compare`, which add the visitor cookie and the access token. Both always answer 200 with no rails or an empty table on any failure.
- **RC-T68 Query additions:** `rails=` keeps only the named rails of a surface (the product page asks the server for its five shared rails, the browser for `recently_viewed`, with `exclude` = everything shown above, so there are no repeats); `variantIds=` lets the cart send its lines as variants (the API maps them to products, which are then left out like `productIds`).
- **RC-T69 Category page:** "Best sellers in <category>" shows on the same condition as the curated banner: page 1, no search words, no filters, so a filtered list is not pushed down.
- **RC-T70 "Add both to cart"** adds this page's buy box offer (in stock) and the first card of "Frequently bought together", one request each, and says which item ("This item and <title>", price for both). A second click while adding does nothing; offline shows the offline line and sends nothing; one failure says which part was added.
- **RC-T71 Cart "You may also like"** has "Add to cart" under each card; adding reloads the cart, so the new line shows and the rail leaves that product out (B1). An empty cart shows "Popular right now".
- **RC-T72 Clicks and views:** a click on a rail card is noted for one minute in session storage, and that product page's view is then sent with `source: 'rail'` and the rail's name (RC-T2).
- **RC-T73 "More in <category>" is gone** from the product page (RC-T32). Where a category has fewer than 4 best sellers and its parent too (review today), the product page shows no rail at the bottom until there are sales.
- **RC-T74 Search:** "People who searched this also bought" sits after the first 12 results (the grid is split in two lists); "Popular right now" shows under the "no results" box.

What was built:

- **Contracts:** `rails` and `variantIds` on the rails query.
- **API:** the two query additions in `reco-rails.service.ts`; integration test extended (cart by variants, `rails` filter).
- **Storefront** `features/reco/`: `server/fetch-rails.ts` (server-only fetch, no cookie, 2.5 s timeout, empty on any failure), BFF routes `app/api/reco/rails` and `app/api/reco/compare`, `ServerRecoRails` / `SurfaceRails` (streamed), `ClientRecoRails` (browser), `RecoRailView` (one rail, shared by both), `RailTracker` (impression after 1 s at 50 %, once; click), `RailSkeleton`, `CompareTable`, `AddBothButton`, `CartSuggestions`, `rail-click.ts`, `rail-title.ts`, `cart-add.ts`. `ProductRailFrame` is the card-style rail box, now shared by `ProductRail` and the suggestion rails. Wired into the product page, category page, search results and no results, 404, cart (lines and empty) and order confirmation. Copy in `common.reco.rails`, `common.reco.together`, `common.reco.compare` (also sent to the browser).
- **Tests:** `rails-route.test.ts` (8: query string, server fetch failures, BFF cookie and token forwarding, bad query, compare) and `rails-client.test.tsx` (12: rails order and titles, failure renders nothing, skeleton and offline, impression timing and once, click to rail view, click note expiry, "Add both" double click and partial failure and offline, cart add once and reload, compare table and its absence). The old `related-rail` and its test were removed.

To check on review (after the owner's refresh: restart API and storefront): groups A–C with the review data, plus F1/F2 on the rails route.

**RC3 checked on review 2026-12-23** (commit `6f48a460`, storefront and API restarted; seeded buyer already signed in in the test browser). Review has no pairs, so for A1, B1 and B2 Claude added 10 temporary "bought together" rows (galaxy-s-flagship and dg1-test-sample-pack), checked, then deleted them (pair table back to 0 rows; cache version bumped each time).

- **Product page (galaxy-s-flagship):** order is Frequently bought together (4), "This item and Classic Cotton Tee, price for both $764.02", Compare with similar items (3 phones; price, rating, delivery 2–5 days for the buyer, seller, Storage, Color, RAM), More from Shopnetic Retail (12, all Shopnetic Retail). "Add both" with a double click → exactly 2 adds, cart 0 → 2.
- **Recently viewed (pixel-8-pro):** newest first (sonos, iphone, galaxy, thinkpad, tee); not the page itself, and fx-max-sku (shown above in More from Shopnetic Retail) left out.
- **Cart:** "You may also like" leaves out the 2 lines; 4 cards (iphone-15-pro held back by the 3-per-seller cap: three Apex Sellers cards already). "Add to cart" double click → 1 add; the cart reloads (3 items) and the rail asks again: fx-vol-12 gone, iphone-15-pro in.
- **Confirmation:** SN-261223-4KSWSG → "Buyers of these items also got" (4); SN-261223-2HY0DP (no pairs) → nothing.
- **Empty states:** search "zzqxnomatch" and an unknown product URL (real 404) → "Popular right now" (4). Category "electronics" (2 best sellers) and search "phone" (no term rows) → no rail, pages normal.
- **Tracking:** stored impressions compare, popular_now ×2 (two pages), more_from_seller (12), then one click; the opened product's view is `source rail, more_from_seller`; reloading galaxy within 30 minutes stored no new view.
- **390 px, dark:** page 380 px wide (no sideways scroll); the compare table scrolls inside its box (324 of 576 px).
- **Findings, fixed:**
  - **RC-T75** The reco BFF routes used the access cookie only. It lives 15 minutes and nothing refreshes it on page loads, so after that a signed-in buyer silently counted as a guest (no Recently viewed, "varies" delivery). Both routes now refresh it once from the refresh cookie, like the cart routes, and set the new cookies; the API's 15-second rotation grace makes parallel refreshes safe. 2 route tests added.
  - Compare images filled the whole column (very tall table on a wide screen); now at most 9 rem wide, centred.
- Not live on review: F1/F2 (slow or failing `/reco/v1/rails`) need the review `.env` delay/fault flags, which Claude does not edit; covered by unit tests (failure renders nothing, offline sends nothing). Open as T645 for the owner.
- Review data changed: 3 cart lines added to buyer@shopnetic.test and removed (cart empty again); 4 product views, rail events (5 impressions, 1 click) stored for that buyer; temporary pairs added and removed; cache version now 7.
- **RC-T75 and the compare images checked on review 2026-12-23** (commit `b327884b`, storefront restarted). Through the storefront with curl, seeded buyer: no cookies → delivery `null`; refresh cookie only → delivery 2–5 days, new access and refresh cookies set, "Recently viewed" 5; both cookies → no refresh. That session had no visitor cookie, so it also shows the account's history on another device (C2). Session signed out afterwards. Compare images now 144 px, table 552 px high.

### RC2 as built (2026-12-23)

Changes from the design above:

- **RC-T55 Stock comes from the search index.** One database query keeps products that are active, not deleted, not hidden by staff and whose buy box offer is active (it also gives each product's buy box seller for the 3-per-seller rule). The cards then come from the index with `inStock = true`, which already uses the right stock rule for files, keys and backorder. Copying that rule into SQL would drift.
- **RC-T56 The rails response carries the cards** (search documents, in order), fetched in one index call per request with the existing `findInStockByProductIds` (as curated slots do). This replaces RC-T28: no public `ids` filter on search, no second call from the storefront.
- **RC-T57 Query:** `productIds` = the cart's products (cart surface; also left out everywhere), `exclude` = products already on the page (cart lines, curated slot products, RC-P11), max 60 each. `pdp` needs `productId`, `category` `categoryId`, `search` `q`, `confirmation` `orderNumber` (422 otherwise). Confirmation and Orders need the signed-in buyer; another buyer's order number gives no rails. No cookie = no history, never an error.
- **RC-T58 Fallback:** the first step with at least 4 usable products wins; steps are never mixed. A product shown in a higher rail is not usable lower down, so a lower rail can move to its fallback or drop out. "More from this seller" has no 3-per-seller cap (it is one seller by design).
- **RC-T59 Home surface** returns only the personal rails (Recently viewed, Inspired by your browsing, Buy again, Deals for you, New in your categories, Popular near you). New arrivals, Deals and Trending stay in the existing home endpoint. Switch off or no history → none of them.
- **RC-T60 Trending (RC-T29):** home "Trending" reads `trending_7d` (hidden products left out, in-stock cards, 8 shown); fewer than 4 → newest, as before. The staff switch "Trending" off → no Trending rail.
- **RC-T61 "Deals for you"** = products of the top categories (and their sub-categories) whose buy box offer has a sale price now, biggest cut first. Campaign prices are not included (campaigns have their own pages and slots, `49`).
- **RC-T62 "Buy again"** leaves out every download and key (the buyer still owns them, RC-P7), parts that were cancelled or returned, and lines whose refunded or refunded-return quantity covers the line.
- **RC-T63 RC-P8 has nothing to filter yet:** there is no adult or restricted category flag in the catalog. Restricted brands are about who may sell, and listings already follow that rule.
- **RC-T64 Cache (RC-T26):** candidate lists without personal data (pairs of one product, lists, similar, search terms, more from this seller) and each person's top categories live 10 minutes in Redis under `reco:c:<version>:…`. Both jobs (and `reco:run`) bump `reco:cache:v` after writing, so new rows show at once; hide and unhide will do the same in RC5. Redis failing never fails a rail. Every rails response is `Cache-Control: private, no-store`.
- **RC-T65 Shared paid rule:** the paid-parts SQL moved to `@shopnetic/payments` (`PAID_PARTS_CTE`), used by the workers' jobs and "Buy again".

What was built:

- **Contracts** (`reco.ts`): rails query and response (`titleKey`, `titleParams` with localised category names, `reason { source, fallback }`, cards), compare query and response, `RECO_RAIL_MIN`, `RECO_RAIL_PER_SELLER_MAX`, `RECO_CACHE_VERSION_KEY`.
- **API** `apps/api/src/reco/`: `rail-assembly.ts` (fallbacks and filters, no database), `reco-rails.service.ts` (candidate lists per surface, shown check, cache, compare), `GET /reco/v1/rails` (300 a minute) and `GET /reco/v1/compare` (120 a minute) on the reco controller; `StorefrontService.getMerchandisingRails` trending from `trending_7d`.
- **Compare (RC-T27):** this product and up to 3 shown similar ones; delivery = the zone days of the signed-in buyer's default address (`ShippingPriceService.estimateForBuyer`), `instant` for downloads and keys, `null` (varies) for guests; the category's options that apply (axes first, first 6) with each product's values. Empty when the product is not shown or has nothing to compare.
- **Workers:** bump the cache version after each hourly and nightly run.
- **Tests:** `rail-assembly.test.ts` (7); `reco.http.test.ts` +2 (query checks, headers, guest and buyer); `reco-rc2.integration.test.ts` (15 with RC-T66, scratch DB, own Redis database 15): every PDP rail and the similar fallback, also-bought fallback without repeats, hidden / not shown / out of stock / left out / switched off, category → parent, recently viewed across the account's browsers and the switch, home personal rails, popular near you (address, else last order), buy again (cancelled, unpaid, downloads, one-time categories), cart, confirmation (other buyer's order), search term, empty states, cache and version bump, compare.

To check on review (after the owner's refresh: restart API and workers): home "Trending" lists real sales of the last 7 days in the order of `trending_7d`; `GET /reco/v1/rails` answers for each surface with the seeded data; `reco:run` then shows the new rows at once.

**RC2 checked on review 2026-12-23** (commit `8f9a92de`, API and workers restarted, jobs run with `reco:run`, cache version bumped to 2; seeded buyer signed in through the API):

- Home "Trending" equals `trending_7d` in order (classic-cotton-tee 13 first, then the two downloads and fx-vol-12) and is no longer the same as New arrivals.
- Empty states: popular now has only 2 products → falls back to trending (4). Responses are `private, no-store`; a product page without `productId` answers 422.
- Product page, category, search, cart, confirmation: no rails, which is right for review's data (no product has 4 similar products or pairs, no category has 4 best sellers, no search term rows).
- Signed-in home: "New in your categories" (8). "Buy again" not shown: only 3 physical products qualify (the rest are downloads and keys). "Popular near you" (CA, 5 products) not shown: 2 are already in "New in" above it, leaving 3.
- Compare: 3 speakers; delivery `null` for a guest, 2–5 days for the buyer (default address CA); no attributes because that category has no category options on review.
- **Finding, fixed: RC-T66.** "More from Shopnetic Retail" showed cards sold by other sellers: the query took every product where the seller wins the buy box on any variant. It now takes only products whose buy box seller (the winner of the cheapest variant, as on the card) is that seller. Test added; it fails on the old code.
- Review data changed: one new session row for buyer@shopnetic.test (API sign-in); reco lists rewritten by `reco:run`.
- RC-T66 checked on review 2026-12-23 (commit `e6d1e6bb`): "More from Shopnetic Retail" on galaxy-s-flagship shows 12 cards, all sold by Shopnetic Retail, not the page product. Note: a restart does not clear the 10-minute Redis cache, so the old list showed until its key expired; a code change to a rail's query shows up to 10 minutes later (or at once after `reco:run`).

## 6. UI Tests Specification

### Group A — Product page (RC3)

- A1 Product with orders that share another product with it (2+ buyers) → "Frequently bought together" shows it; "Add both to cart" adds both once (double click = one request).
- A2 Product with no co-purchases → "Frequently bought together" is not there; "Customers also bought" falls back as RC-T22; with nothing at all the section is absent, no empty box.
- A3 "Customers who viewed this also viewed" after 3 visitors view A and B in one visit → B shows on A; with 2 visitors it does not.
- A4 "More from this seller" shows the buy-box seller's other shown products, never this one; an out-of-stock or suppressed product never shows.
- A5 "Compare with similar items": up to 4 columns, this product first, price, rating, delivery and attributes; phone width scrolls sideways inside the table only.
- A6 "Best sellers in <category>" replaces "More in <category>"; a new category with no sales uses the parent category or is absent.
- A7 No product appears twice on one page; at most 3 cards from one seller in a rail; a hidden product never shows.
- A8 "Recently viewed" lists the last viewed products, newest first, not the current one.

### Group B — Cart, confirmation, empty states (RC3)

- B1 Cart "You may also like" never shows an item already in the cart; adding one from the rail updates the cart and the rail.
- B2 Order confirmation "Buyers of these items also got" shows for an order with known pairs and is absent otherwise.
- B3 Empty cart, a search with no results, and the 404 page show "Popular right now".
- B4 Category page shows "Best sellers in <category>" above the grid and below a curated banner.
- B5 Search with a query, page 1 → "People who searched this also bought" under the first results (after 3 buyers searched and bought); page 2 or no query → absent.

### Group C — Tracking and privacy (RC0, RC3)

- C1 A product page open 2 seconds counts one view; a reload within 30 minutes does not count again; closing before 2 seconds counts none.
- C2 Guest views 3 products, signs in → the history is on the account; another device of the same account shows the same recently viewed.
- C3 Account → "Personalised suggestions" off → new views are not stored, Recently viewed and personal home rails disappear, general rails stay.
- C4 "Clear my history" asks once, then recently viewed is empty and personal rails disappear; the cookie id changes.
- C5 Privacy notice explains the history and lets a guest switch it off.
- C6 Account deletion removes the buyer's history (checked in the database by Claude).

### Group D — Home and Orders (RC4)

- D1 Signed-in buyer with history: Recently viewed, Inspired by your browsing, Buy again, Deals for you, New in your categories, Popular near you — in that order, below the curated slots.
- D2 Guest with no history: only general rails; the trending rail shows real best sellers of the last 7 days.
- D3 Buy again leaves out a key or file still owned and products in a "one-time" category; the Orders page "Buy again" adds the item to the cart.
- D4 Popular near you uses the default address's state; no address → absent.
- D5 A curated rail's product is not repeated in the automatic rails below.

### Group E — Staff (RC5)

- E1 Admin "Suggestions": switch "Customers who bought this also bought" off → it is gone on the product page at the next load; switch on → back; audit row "reco.rail_switched" links to the Suggestions page. [RC-T83, RC-T87]
- E2 Hide a product with a note → gone from every rail at the next load (still on sale and in search); a note under 3 characters is refused before sending; hiding it twice says "already hidden"; "Show again" brings it back at the next load; audit rows link to the product; an audit link with `?target=` pins and tints the row. [RC-T38]
- E3 "Why is this suggested?": each product page rail with its steps ("in the list", "usable"), the list used (own or fallback), the reason per product (buyers, visitors, units); a switched-off rail says "Switched off"; a hidden product shows the banner. [RC-T84]
- E4 Two tabs: switch a rail in one, then in the other → "Someone else changed this switch", the list reloads (409). [H7]
- E5 Service Admin: the page opens, the lookup works, the switches are greyed out, no hide form, no "Show again". Delivery staff: no "Suggestions" in the menu, the URL is 404. [RC-T86]
- E6 Last job runs: after `reco:run -- --job=hourly` and `--job=nightly` the two runs show with rows per kind; a kind that drops from 100+ to 0 a day later appears once on the reconciliation list ("Suggestions job wrote nothing"). [RC-T82, RC-T85]

### Group F — Loading, Error & Network Resiliency (RC3–RC5)

- F1 Slow API (`DEV_RESPONSE_DELAY_MS` on `/reco/v1/rails`) → rail skeletons while the rest of the page is already usable; no layout jump when rails arrive.
- F2 500, malformed or empty answer on `/reco/v1/rails` → the rails are simply absent; the page works; no error box. Admin page faults show its localized error with Try again.
- F3 Offline → `/api/events` failures are silent; the account switch and "Clear my history" are off with the offline line.
- F4 390 px and dark mode: every rail, the compare table and the admin page without sideways page scroll.
- F5 Double click on "Add both to cart", "Buy again", the switch and "Clear my history" → one request each.

## 7. Left out for now

Learned ranking, A/B experiments, sponsored placements, weekly "Picked for you" email, seller traffic reports (seller depth phase), weight tuning, "Price drop on viewed" (owner did not pick it), "Top rated in category" (owner did not pick it), real sales field in the search index.

## Changelog

- 2026-12-23 — Shipped: RC0–RC5 and fixes checked on review; by-hand rows moved to `Manual_UI_tests.txt` section 31.
- 2026-12-23 — RC-T88 checked on review; E2 and E3 pass.
- 2026-12-23 — RC5 checked on review (E1, E4–E6 pass; E3 step labels → RC-T88 fix built).
- 2026-12-23 — RC5 built (admin Suggestions page, permissions, job runs, empty-job issue; RC-T82 to T87; group E rewritten).
- 2026-12-23 — RC-T81: no seller cap on Recently viewed and Buy again (owner).
- 2026-12-23 — RC4 checked on review; open question on the seller cap for own-history rails.
- 2026-12-23 — RC4 built (home personal rails, Orders "Buy again"; RC-T76 to T80).
- 2026-12-23 — RC3 checked on review; finding RC-T75 (personal rails lost after the access cookie ran out) and compare image size fixed.
- 2026-12-23 — RC3 built (storefront rails, compare table, cart, confirmation, empty states, category, search; RC-T67 to T74).
- 2026-12-23 — RC2 checked on review; finding RC-T66 (more from this seller showed other sellers' cards) fixed.
- 2026-12-23 — RC2 built: `GET /reco/v1/rails` for every surface with fallbacks and filters, `GET /reco/v1/compare`, Redis cache with job version, home Trending from units sold; RC-T55 to RC-T65 (cards in the response replace the search `ids` filter).
- 2026-12-23 — RC1 checked on review (schedulers, both jobs, trending equals the report table, similar in category).
- 2026-12-23 — RC1 built: `reco-hourly` lists from the report table, `reco-nightly` pairs, term products and similar products, `reco:run`, category `repeat_purchase`; RC-T49 to RC-T54.
- 2026-12-23 — RC-T48 checked on review (search and category sources); RC0 done.
- 2026-12-23 — RC0 checked on review (C1–C5, RC-P13, F3 passed); finding: view source `direct` after moving inside the site → fix RC-T48 built.
- 2026-12-23 — RC0 built (capture, switch, clear history, retention); RC-T41 to RC-T47 added; proposals accepted (owner: "yes start").
- 2026-12-23 — Plan written (Claude). Owner decisions RC-D1 to RC-D8 taken; proposals RC-P1 to RC-P16 waiting for the owner's yes.
