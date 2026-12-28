# 49 — Platform campaigns, flash sales and merchandising slots

Status: SHIPPED 2026-12-16 — CM0–CM4 built 2026-12-15 and 2026-12-16 and all passed on review (CM3 after six fixes). Section 9 (seller 403 fix, other modules) built and passed on review 2026-12-16. Owner decisions taken 2026-12-11; Claude's proposals in section 1 taken as accepted with the owner's "start" on 2026-12-15.
Phase: `21` Phase 2b #3 (owner order 2026-12-11; after returns `47` and messaging `48`).
Related: `34-coupons-and-promotions.md` (coupon engine, sale items CP-D6, commission CP-D4, volume prices CP-D37, points), `05-features-seller.md` (participate in campaigns, flash sales), `06-features-admin.md` (platform promotions, merch slots), `11` search (index, badges), `15-realtime-and-notifications.md` (bell, Web Push), `42-order-lifecycle.md` (ledger), `30-reporting-and-analytics.md` (reports), `10-seo-strategy.md` (landing pages).

Shorthand in this file: **CM-D** = owner decision, **CM-P** = Claude's proposal, accepted 2026-12-15, **CM-T** = technical decision taken by Claude, **CM0…CM4** = build batches. **Campaign** = a platform sales event (e.g. "12.12 Sale") with dates and rules. **Flash sale** = a short campaign where each offer has a limited deal quantity. **Entry** = one offer taking part in one campaign, with its campaign price. **Slot** = a place on the storefront that admin fills (home hero, home rail, category banner, search "Featured" row). **Reference price** = the lowest price the offer had in the last 30 days.

## 0. Owner decisions (2026-12-11)

| # | Decision |
| --- | --- |
| CM-D1 | **Both ways in:** sellers apply with their offers, and admin can invite specific offers. Admin approves every seller application; an invited offer goes live when the seller accepts. |
| CM-D2 | **Funding split per campaign.** Admin sets who pays the discount for each campaign (e.g. seller 100 %, or platform 30 % / seller 70 %). The platform part counts against the campaign budget; the seller part lowers the seller's earning (same rules as co-funded coupons, `34` CP-D3/CP-D4). |
| CM-D3 | **Flash sales have a deal quantity and an optional per-buyer limit.** The seller commits N units at the flash price; after N are sold the offer goes back to its normal price ("Sold out at deal price"). Progress bar "x % claimed". |
| CM-D4 | **Slots are free and curated by admin** (home hero, home rails, category top, search top). No paid placements at launch. |
| CM-D5 | **A campaign price counts as a sale price:** codes, spend tiers and deals apply only when they have "also on sale items" on (`34` CP-D6); points always apply; with a volume price the buyer pays the lower of the two (`34` CP-D37). |
| CM-D6 | **No fake discounts:** the campaign price must be at least the campaign's minimum discount below the offer's **lowest price in the last 30 days**. Price history is kept per offer. |
| CM-D7 | **Buyers see campaign pages, badges and reminders:** a landing page per campaign (banner, countdown, filters), home hero and rails from slots, "Flash sale ends in 02:14:10" on cards and the product page, and "Remind me" (bell when it starts). |
| CM-D8 | **Commission on the price after the seller's part of the discount** (`34` CP-D4); the platform-paid part never lowers the seller's earning or the commission base. |

## 1. Claude's proposals (CM-P, accepted 2026-12-15)

| # | Proposal | Why |
| --- | --- | --- |
| CM-P1 | **Two campaign types on one engine:** *Event* (days or weeks, no deal quantity needed) and *Flash sale* (at most 24 hours, deal quantity required). | Same pricing, ledger and pages; flash only adds quantity and the countdown. |
| CM-P2 | **Applications close 3 days before start** (admin can change per campaign). After approval the campaign price and quantity are locked; the seller can withdraw an entry only before start; after start only admin can remove it (audited). | Buyers must not see prices change mid-event; admin needs review time. |
| CM-P3 | **An offer is in at most one campaign at a time** (overlapping dates refused). During its entry the seller's own sale price is ignored if it is higher, used if lower (buyer always gets the lowest). | Simple pricing; no double discount. |
| CM-P4 | **Budget used up:** at 80 % admin gets a bell; at 100 % the platform-funded part stops for new orders — entries continue with the seller part only if the seller opted in "continue on my own", otherwise they end. | A budget must be a hard stop; sellers should not suddenly pay more without agreeing. |
| CM-P5 | **Slots:** home hero carousel (up to 5 banners), up to 4 curated home rails placed above the automatic rails, one banner per category page (inherits to children unless set), and a "Featured" row of up to 4 products at the top of search results for chosen categories / keywords, labelled "Featured". Each slot item has start / end dates; an empty slot falls back to today's automatic content. | Covers `06` "homepage/merch slots, featured placement" with free curation. |
| CM-P6 | **"Remind me"**: bell at the start for signed-in buyers, plus Web Push for buyers who already allowed it. No email (same spirit as messaging MS-D7). Guests are asked to sign in. | Uses existing channels only. |
| CM-P7 | **Per-buyer limit needs a signed-in buyer:** a flash item with a limit can be bought only when signed in (checkout already requires it); the limit counts placed orders, not cancelled ones. | Guests could otherwise bypass it. |
| CM-P8 | **Deal quantity is held at checkout** like stock (the 15-minute hold); a cancelled order returns its units to the deal quantity only while the campaign runs. | No overselling at the deal price. |
| CM-P9 | **Reference price at go-live:** price history starts when CM0 ships; until an offer has 30 days of history, its lowest price since history began (or the current price) is the reference. | There is no price history today. |
| CM-P10 | **Campaign results page for admin and sellers:** orders, units, sales, platform spend vs budget, per seller / per entry; CSV. Built from order lines, not new rollups. | Admin needs to judge a campaign; small. |

## 2. Where we start (built before this phase)

- **Offer sale price** (`inventory.offer.sale_price_minor`, `sale_starts_at`, `sale_ends_at`) with `effectivePriceMinor` in `@shopnetic/contracts` used by cart, revalidation, checkout and the buy box; `sale-window-sweeper` in workers reindexes at window edges.
- **Promotion engine** (`34`): platform / seller / co-funded codes with budgets and ledger (`promotion_expense`), spend tiers, deals, volume prices, points; order lines carry `platform_discount_minor` / `seller_discount_minor`.
- **Home page rails** (`/catalog/v1/merchandising/rails`): New arrivals, Deals, Trending — all automatic from search; no admin control, no banners, no campaign pages.
- **Search** (Meilisearch, `11`): documents with price and badges; reindex through the outbox.
- **No price history** table existed before CM0.

## 3. Worked example

12.12 Sale (Event, Dec 12 00:00 – Dec 13 23:59 UTC), minimum discount 10 %, split platform 30 % / seller 70 %, platform budget $5,000.

Apex applies with the tee: normal price $20.00, lowest price in the last 30 days $19.00 → campaign price must be ≤ $17.10. Apex asks $15.00; admin approves.

| A buyer buys 1 tee on Dec 12 | Amount |
| --- | --- |
| Discount from the normal price | $5.00 |
| Platform pays (30 %) | $1.50 → `promotion_expense`, budget used $1.50 |
| Seller pays (70 %) | $3.50 → order line `seller_discount_minor` |
| Buyer pays for the item | $15.00 (+ shipping, tax) |
| Commission base (CM-D8) | $20.00 − $3.50 = $16.50 → commission $1.65 |

Flash sale on Dec 12, 20:00–22:00: Sol 113 commits 50 mugs at $6.00 (normal $10.00, limit 2 per buyer). After 50 placed units the product page shows "Sold out at deal price" and $10.00.

## 4. Technical design (CM-T, taken by Claude)

### 4.1 Data (CM-T1 – CM-T5), schema `promotion`, expand-only

- **CM-T1** `promotion.platform_campaign`: id, slug, type (`event` / `flash`), name and description (`LocalizedText`), banner keys (desktop / mobile), starts_at, ends_at, applications_close_at, min_discount_bps, platform_share_bps (0–10000), budget_minor, spent_minor, status (`draft` / `open` / `scheduled` / `live` / `ended` / `cancelled`), allow_seller_continue (CM-P4), category scope (optional list), created_by, `updated_at` guard.
- **CM-T2** `promotion.campaign_entry`: campaign_id, offer_id, seller_id, campaign_price_minor, reference_price_minor (snapshot at apply), deal_qty, sold_qty, held_qty, per_buyer_limit, origin (`applied` / `invited`), status (`pending` / `approved` / `rejected` / `invited` / `withdrawn` / `removed` / `sold_out`), decided_by, reject_reason, seller_continue (CM-P4). Exclusion constraint: one live-or-scheduled entry per offer per overlapping time range (CM-P3).
- **CM-T3** `inventory.offer_price_history`: offer_id, effective price, from_at, to_at — written on every price or sale change (trigger-free, in the offer service) and at sale window edges (sweeper). Reference price = min over the last 30 days.
- **CM-T4** `promotion.slot_item`: slot (`home_hero` / `home_rail` / `category_banner` / `search_featured`; since 2026-12-25 also `home_aisle`, `54` SR-T11), position, target (campaign / category / product list / URL inside the site), title and image (`LocalizedText`, keys), category_id or keywords (for category and search slots), starts_at, ends_at, created_by.
- **CM-T5** `promotion.campaign_reminder` (campaign_id, account_id, notified_at); order line gains `campaign_entry_id` and `campaign_platform_discount_minor` (informational, like `deal_discount_minor`).

As built in CM0 (2026-12-15):

- **Entry dates:** `campaign_entry` carries the campaign's `starts_at` / `ends_at`, kept equal by the foreign key. An exclusion constraint (extension `btree_gist`) then keeps an offer in one campaign at a time. `pending`, `approved` and `sold_out` entries take the offer; an unanswered invitation does not. Back-to-back campaigns are fine. Moving a campaign onto another one of the same offer fails, so CM1 must turn that into a 409.
- **One entry per offer per campaign:** applying again after a rejection or withdrawal reuses the row.
- **Budget:** required when the platform pays a part, not allowed when it pays nothing. `budget_warned_at` / `budget_used_up_at` make each admin bell ring once (CM-T9).
- **Slot rules** are checks in the database: exactly one target, links only inside the site, at most 4 featured products.
- **Price history** holds the normal or sale price with its currency, never a campaign price. `packages/db/src/offer-price-history.ts` is the only writer: call `catchUpOfferPrice` before and `recordOfferPrice` after any change of an offer's price, sale or currency, in the same transaction. Used by the offer service (create, edit), review approval, CSV import, the seed and `sale-window-sweeper`. Sale starts and ends are recorded at their own time even when the sweeper runs late. The migration starts every offer's history at its price of that moment (CM-P9).
- **Contracts** for campaigns and entries are in `packages/contracts/src/campaigns.ts`; slot contracts come with CM4.

As built in CM1 (2026-12-15):

- **Entry status `expired`** (migration `20270111100000`): an application or invitation that nobody decided before the start. The seller gets a bell.
- **Reference price check** runs on apply, accept, invite and approve, so a price that stopped being low enough since the application is caught at approval. A refused line comes back with its own reason (`CAMPAIGN_ENTRY_RULES` in contracts).
- **Bulk approve** skips the offers that no longer pass and names them; the rest are approved.
- **Terms lock:** once a seller took part, type, dates, discount, split and categories stay as they are. While live only the texts and the budget can change. Errors: `CAMPAIGN_TERMS_LOCKED`, `CAMPAIGN_CLOSED`, `CAMPAIGN_SLUG_TAKEN`.
- **Seller permission** is checked in the service with the seller's id (`assertCan(actor, permission, { sellerId })`), not with the route decorator. Grants given at onboarding are scoped to the shop, and the decorator without a scope refuses them with 403.
- **Jobs:** `campaign-sweep` (every minute, status moves and seller bells) and `campaign-applications-bell` (daily 09:00 UTC, one admin bell per campaign with waiting applications).
- **Seller notices** are one type, `seller.campaign_update` (bell only): invited, approved, rejected, removed, started, cancelled, expired. "Sold out" comes with CM2b.
- **Moved to CM3a:** banner upload (nothing shows a banner before the landing page). The form keeps banner keys that are already stored. Results are in CM3b.

### 4.2 Pricing (CM-T6 – CM-T9)

- **CM-T6** `effectivePrice(offer, entry?, now)` in `@shopnetic/contracts`: lowest of normal price, active seller sale price, and active campaign price when the entry is live and `sold_qty + held_qty < deal_qty` (flash). Returns which one won and the campaign entry id. Every current caller of `effectivePriceMinor` moves to it (cart, revalidation, checkout, buy box, search document, seller views).
- **CM-T7** Funding at placement: the line's unit price stays the normal price; the campaign discount is split into `platform_discount_minor` (platform share) and `seller_discount_minor` (seller share), so commission (CM-D8), invoices (`46`), refunds (CP-D8) and returns (`47`) work unchanged. The line is marked as a sale item for CP-D6.
- **CM-T8** Deal quantity and buyer limit: checked and held in the checkout hold transaction (row lock on the entry), committed at placement, released by the hold sweeper and by cancellations while live (CM-P8). Errors 409 `DEAL_SOLD_OUT`, `DEAL_LIMIT_REACHED` with the line ids.
- **CM-T9** Budget: platform part added to `spent_minor` at placement in the same transaction; at ≥ 80 % an admin bell once; at 100 % entries switch per CM-P4. Cancellations before pickup give the budget back (same as coupons CP-D8).

### 4.2a CM2 rules in detail (CM-T18 – CM-T27, 2026-12-15)

These settle what 4.2 left open. Where they differ from 4.1 or 4.2, these win.

Words: **own price** = the offer's price without the campaign (its active sale price, else its normal price). **C** = campaign price.

- **CM-T18 When the campaign price is on.** New columns `campaign_entry.live_from` and `live_to`. An entry is **on** when `live_from` is set, `live_to` is null and now is before `ends_at`. The sweeper sets `live_from` at the start. `live_to` is set at the end, on removal, on cancel, when sold out, and when the budget stops the entry. One shared function and one SQL fragment decide this; no caller writes its own rule. The migration fills `live_from` / `live_to` for campaigns that already started.
- **CM-T19 Which price wins.** The buyer pays the lowest of own price, volume price and C. C wins only when it is strictly lower than both. When it does not win, the line has no entry id, uses no deal units and no budget. When C wins, `volume_bps` is 0.
- **CM-T20 How the discount is split.** Per line: discount `D = (own price − C) × qty`. Platform part `P = floor((min(own price, funding base) − C) × qty × platform share)`, never below 0. Seller part `S = D − P`. **Funding base** = the offer's own price when the entry was approved or accepted (new column `funding_base_minor`; the migration fills it with the offer's price). Without it a seller could raise the price after approval and make the platform pay more.
- **CM-T21 How it is stored.** Codes, deals, tiers, points, shipping and tax are worked out on C, with the line marked as a sale item (CM-D5). What is saved keeps the own price: `unit_price_minor` = own price, `on_sale` = true, and P and S are added to the line's and parcel's `platform_discount_minor` / `seller_discount_minor`. `campaign_platform_discount_minor` = P. So commission, ledger, invoices, refunds and returns work without changes. Section 3 is the check: $20.00 unit, $1.50 + $3.50 discount, $15.00 paid, commission $1.65.
- **CM-T22 Holds.** New table `promotion.campaign_claim` (session, account, entry, campaign, qty, platform part, expires_at; unique per session and entry), like `coupon_claim`. Created in the stock hold transaction, deleted at placement, on leaving checkout and by `checkout-hold-sweeper`. Held units and held budget are always the sum of claims that have not expired. The column `held_qty` from CM0 is not used.
- **CM-T23 Uses.** New table `promotion.campaign_use` (entry, campaign, order, parcel, order line (unique), account, qty, platform part, `reversed_at`), like `bogo_deal_use`. Written at placement in the same transaction that adds to `sold_qty` and `spent_minor`.
- **CM-T24 Units and buyer limit.** Units left = `deal_qty − sold_qty −` units held by other sessions. A line is never split over two prices:
  - units left 0 → the own price applies; at checkout 409 `DEAL_SOLD_OUT` once (with `left: 0`), then the buyer can go on at the own price;
  - units left above 0 but below the line quantity → 409 `DEAL_SOLD_OUT` with `left`; the buyer lowers the quantity;
  - buyer limit: units this account bought (not reversed) + held in other sessions + this line above the limit → 409 `DEAL_LIMIT_REACHED` with `limit` and `bought`.
  The cart shows the same messages before checkout, and checkout is blocked until the quantity is lowered. When `sold_qty` reaches `deal_qty` the entry becomes `sold_out` and `live_to` is set.
- **CM-T25 Budget.** Budget left = `budget_minor − spent_minor −` platform parts held by other sessions. When P does not fit: an entry with "continue on my own" (and the campaign allows it) keeps C with P = 0 and S = D; any other entry falls back to the own price. The budget counts as **used up** when what is left after a placement is below the smallest one-unit P of the entries that are on. Then `budget_used_up_at` is set and entries without "continue" get `live_to`. One function works this state out again after a placement, a cancellation or a budget change by admin, in both directions: when a unit fits again, `budget_used_up_at` is cleared and the `approved` entries of the live campaign that the budget stopped go on again.
- **CM-T26 Cancellation.** Per parcel cancelled before pickup (not per whole order as with codes): its uses get `reversed_at` once, and P comes back to `spent_minor`, also after the campaign ended, so results show what was really spent. Units come back to `sold_qty` only while the campaign is live; a `sold_out` entry then goes on again. Refunds and returns after pickup give nothing back. Called at the two places that call `reverseCouponRedemptionsIfFullCancel`.
- **CM-T27 Campaign prices count as "lowest price in 30 days"** (owner, 2026-12-15). `lowestRecentPriceMinor` also looks at C of every other entry of the offer that was on at any time in the last 30 days (`live_from` / `live_to`). `offer_price_history` itself still holds only own prices. Example: the tee ran at $15.00 until Dec 13; a new campaign with a 10 % minimum needs $13.50 or less until 30 days after that. A campaign price that never went on does not count.

Lock order in hold and placement: stock (as today), then campaigns by id, then entries by id, then the coupon engine. Budget bells ring once per budget amount: the sweeper sends them from `budget_warned_at` (80 %) and a new `budget_used_up_bell_at`; both are cleared only when admin changes the budget.

**As built in CM2a (2026-12-15, agy started, Claude finished; passed on review 2026-12-16).** Migration `20270112100000_campaigns_cm2a`.

- One price rule, `resolveCampaignPricing` in `packages/contracts/src/pricing.ts`, loaded by `packages/db/src/campaign-pricing.ts` (moved there in CM2b) and used by the cart, the checkout session, the hold and placement. Lines of one campaign in one order share the budget: each line sees what the lines before it took.
- **Blocks checkout or not.** Only "some left, but the line asks for more" blocks (`dealNeedsLowerQty`): fewer units left than asked, or a buyer limit with units still free. No units left, budget used up, or a buyer limit already fully used → own price, checkout stays open and the buyer is told.
- **A deal lost at hold or placement** answers 409 once and returns the re-priced `session`, already saved. The checkout page shows old → new total and holds again by itself; the next try goes on at the own price.
- The cart and the session do not count the buyer's own open session as "held by others". An open session is reused only if each line still has the same campaign entry.
- "Used up" (CM-T25) looks at the smallest one-unit P of all approved entries of the campaign, also those with "continue on my own".
- A campaign that was cancelled, or an entry removed, before it started gets no `live_from`, so it does not count for CM-T27.
- **Price fields.** Cart: `unitPriceMinor` = C, `listUnitPriceMinor` = own price (struck through). Checkout session and orders: `unitPriceMinor` = own price, with the campaign price, name and P / S beside it.
- **Screens.** Buyer: campaign name on the line and a "Campaign discount" row in every summary; the parcel "Discount" row at checkout leaves it out, because the line price already has it. Seller and admin order pages show the split; the invoice names the campaign under the item.

**As built in CM2b (2026-12-15, Claude; passed on review 2026-12-16).** Migration `20270113100000_campaigns_cm2b` (`campaign_entry.sold_out_notice_at`).

- **One shown price.** `loadListedCampaignPrices` (`packages/db`) gives the campaign price of an offer at quantity 1, for no buyer in particular. The product page, shop page, both buy boxes (API and worker), the search document and the seller offer list all use it. It only returns an offer whose campaign price wins, or whose deal units are gone (`soldOut`).
- **Held units.** The product page and shop page are worked out on each request and count units in open checkouts. The buy box, search document and seller offer list do **not** count them: they are stored or shared views, and nothing would refresh them when a hold runs out. So while the last unit is in someone's checkout (at most 15 minutes), search can still show the deal and the product page says "Sold out at deal price".
- **Struck price** is the own price: the sale price when the seller has a sale, else the normal price. The sale end line is hidden while the campaign price is shown. "Sold out at deal price" shows on the product page, other offers and cards until the entry's end.
- **Price on or off.** One helper, `emitCampaignPriceChanged`, writes `campaign.offer_price_changed` to the inventory outbox in the same transaction as start, end, cancel, remove, sold out, on again, budget stop and budget reopen. The worker then works out the buy box, then queues the search document, then sends `price.updated` and `buybox.updated`. The event name is outside the prefixes the relay sends straight to search: otherwise the document would copy the old buy box price.
- **Open product pages.** The product data is cached for 60 seconds, so a live refresh used to show the old price (also for normal price changes). The page now calls `POST /api/catalog/products/[slug]/expire` first, which drops that product's cached data (at most once a second per product).
- **Old cached pages.** The data cache used to give the first visitor after a quiet time its old copy, whatever its age: a deal that was over, or no deal while one ran. Product and shop reads now check the age of the copy (`neverOlder` in `apps/storefront/src/features/catalog/api.ts`) and read again first, so a product page is at most 60 seconds behind. Found on review 2026-12-16.
- **Seller notice `sold_out`:** at most once a day (UTC) per offer.
- **Admin bells** ring from `campaign-sweep`: `campaign.budget_warning` at 80 %, `campaign.budget_used_up` at the end, once per budget amount. If both happen within one minute only "used up" rings.
- Orders and bells no longer move the campaign's `updated_at`. Before, every order made an admin's open edit form stale (409).

### 4.2b CM3a rules in detail (CM-T28 – CM-T34, 2026-12-16)

- **CM-T28 Banners.** Two optional images per campaign. JPG, PNG or WebP, at most 5 MB. Desktop at least 1200 × 375 px (shown about 16:5), mobile at least 750 × 500 px (shown 3:2); other shapes are cropped. The desktop image is used on phones when there is no mobile one; with no image the page shows a plain header. Files go under `campaign/<uuid>/…`, never under `product/` or `offer/`: the media cleanup job deletes unknown files there. On save the server accepts only a key under `campaign/` whose file exists, is a real image and has the right size; a key that did not change is not checked again. Banners count as texts: they can change while live, not after the end. Replaced files stay in storage (no cleanup yet).
- **CM-T29 Who sees the page.** `/campaigns/[slug]`: `draft`, `open` and `cancelled` answer 404. `scheduled`: banner, texts and "Starts in …", no products and no prices. `live`: products. `ended`: "This sale has ended" with links to home and to running campaigns, not indexed by search engines. The status follows the dates, not only the stored status: past `ends_at` it is ended, also before the sweeper ran. The sitemap lists `scheduled` and `live`.
- **CM-T30 Products on the page.** One card per product, 24 per page, from the database and not from search. Only entries that are on or sold out, of offers a buyer can see (active product, variant and offer, approved seller). The price comes from `loadListedCampaignPrices`, so it equals the product page. A product with several entries shows the one with the lowest price that can still be bought and links to that variant. Order: can be bought first, then sold out or out of stock. Sorts: biggest discount (default), price up, price down; ties by product id. Category filter: only categories that have products here; a category includes its children. A bad category, sort or page falls back to the default, no error page.
- **CM-T31 Freshness.** The page data is cached for 60 seconds at most, also for the first visitor (`neverOlder`, as on product pages). No live socket on this page.
- **CM-T32 Countdown.** Shown for a flash sale always, and for an event in its last 24 hours; longer than that shows the end date. Format `02:14:10`, with days before it when needed. The server and first client paint show the end date, the clock starts after that. Screen readers get the end time once, not every second. At 0 it shows "Ended" and the page refreshes once (product and landing page, after a random 0–5 seconds); cards only change the text.
- **CM-T33 "x % claimed".** `floor(sold_qty × 100 / deal_qty)`, only for entries with a deal quantity; sold out = 100. Units in open checkouts do not count. Buyers get the percent, never the numbers. Search, category and shop cards do not show it, because their data is not refreshed at each sale.
- **CM-T34 Price state for admin and seller.** An approved entry of a live campaign gets a state: **on**; **off, campaign budget** (one unit's platform part does not fit in the budget left, and the entry does not continue on its own); **off, own price is lower**. Admin and seller see it next to "Approved"; the seller never sees amounts of the budget. Admin also sees a warning on waiting, invited and approved entries when one unit's platform part is above the budget left, before approving: "One unit costs Shopnetic $28.50, more than the $20.00 left". Approving stays possible. One shared function decides this, built on `resolveCampaignPricing`. Found on review 2026-12-16.

**As built in CM3a (2026-12-16, passed on review).** No migration.

- **Banner upload:** `POST /admin/v1/campaigns/banner-upload-url` (rate limited, `campaign:manage`) issues keys under `campaign/<uuid>/<slot>-...`. Both `uploadLocal` and `CampaignsService.create`/`update` validate <= 5 MB, JPG/PNG/WebP magic bytes matching extension, and minimum pixel dimensions (1200 x 375 desktop, 750 x 500 mobile) via `validateCampaignBannerBuffer`. Unchanged keys are skipped on edit; live campaigns allow banner changes; ended/cancelled refuse.
- **Public landing API & page:** `GET /catalog/v1/campaigns`, `GET /catalog/v1/campaigns/:slug`, `GET /catalog/v1/campaigns/:slug/products` (`StorefrontCampaignsService`) backed by `loadListedCampaignPrices` (`countHeld: true`, matching the PDP). `/[locale]/campaigns/[slug]` renders server-side with `neverOlder: true`, metadata/canonical/`SaleEvent` JSON-LD, responsive `<picture>` banner, `scheduled` notice, `ended` noindex page with running campaign links, category filter (with ltree descendants), sort, and 24/page pagination.
- **Countdown & claimed %:** One shared `<CampaignCountdown>` component used on landing page, PDP (`refreshOnZero: true`), and product cards (`refreshOnZero: false`), rendering UTC date on SSR/first paint and `aria-label` once for screen readers. `computeDealClaimedPct` (`floor(sold_qty * 100 / deal_qty)`) shows `x % claimed` on PDP, landing cards, and cart line only.
- **Price state:** `evaluateCampaignEntryState` (built on `resolveCampaignPricing`) populates `priceState` for admin & seller and `budgetShortfall` for admin only (`null` for seller).
- **Search fields:** `campaignSlug`, `campaignType`, `campaignEndsAt` added nullable with `.default(null)` on `SearchDocument` and `SearchSellerOffer`.

### 4.2c CM3b rules in detail (CM-T35 – CM-T41, 2026-12-16)

- **CM-T35 "Remind me" button.** On the landing page while the campaign is `scheduled`, nowhere else. Guest: the button sends them to sign-in and back to the same page; nothing is saved until they press it again. Signed in: "Remind me" ↔ "Reminder set", pressing again removes it. Setting it twice keeps one reminder (`campaign_reminder` from CM0). Setting one for a campaign that is not `scheduled` → 409 `CAMPAIGN_REMINDER_CLOSED` and the page refreshes; draft, open and cancelled answer 404 like the page. The page itself is cached and the same for everybody, so the button reads its own state after load, only for a signed-in buyer. A reminder count is never shown.
- **CM-T36 Page at the start and the end.** The landing page is cached for 60 seconds and the sweeper runs every minute, so one refresh at 0 can still bring the old page back. After the countdown reaches 0 the page refreshes after 0–5 seconds (as now) and, while the server still gives the old status, again every 30 seconds, at most 5 more times. It stops as soon as the status changes or the page closes. Product page and cards stay as in CM-T32. Found while writing CM3b.
- **CM-T37 Sending reminders.** `campaign-sweep` sends them in its own step: campaign `live`, started at least 60 seconds ago (so the page behind the link shows products), reminder with `notified_at` empty. In one transaction, at most 500 reminders at a time: lock the rows (`FOR UPDATE SKIP LOCKED`), set `notified_at`, write one outbox event per buyer. One event per buyer, not one for all: the dispatch job stops at the first failed push and the buyers after it would hear nothing. Each reminder is sent once. Not sent: cancelled campaigns, campaigns that ended before the step ran, buyers whose account is not `active`. Dates moved before the start → the reminder follows the new start.
- **CM-T38 The notice.** New type `buyer.campaign_started`, transactional (the buyer asked for it), channels bell and push, both on by default, can be turned off in notification settings; never email or SMS. Text "12.12 Sale has started" with a link to `/campaigns/<slug>`. Push goes only to browsers the buyer already allowed; pressing "Remind me" does not ask for that permission. Quiet hours delay a push, so the notice carries the campaign's end: a push that would leave after the end is dropped, and its lifetime at the push service is never longer than the time left. Anonymizing a buyer deletes the reminders.
- **CM-T39 What the results count.** Source: `campaign_use` with its order line and entry; no new table. Per entry, over uses that are not reversed:
  - **orders** = different orders; **units** = sum of quantity; **sales** = campaign price × units (before codes, points, shipping and tax);
  - **discount** D = (line's own price − campaign price) × quantity; **platform paid** P = `platform_part_minor`; **seller paid** = D − P;
  - **cancelled units** = quantity of reversed uses. Returns and refunds after pickup are not taken off; the page says so.
  Section 3 is the check: 1 order, 1 unit, sales $15.00, discount $5.00, platform $1.50, seller $3.50. Orders in a total are counted once, so a total can be lower than the sum of its rows. Total platform paid equals `platform_campaign.spent_minor`. One shared query gives rows, totals and CSV.
- **CM-T40 Results screens.** A "Results" section on the campaign page of admin and seller for a campaign that is live, ended, or cancelled after it started; not before. Rows: every entry that was ever on (`live_from` set), also with 0 sales, plus removed and sold-out ones. Order: sales high to low, then entry id; 50 per page. Admin: totals, platform paid against the budget, and a switch "By offer" / "By seller"; `campaign:manage` is enough, because that page shows the budget already. Seller: own entries and own totals only, never the campaign's budget, spent amount or other shops. Numbers are worked out on each request, with "As of" time and a Refresh button.
- **CM-T41 CSV.** Same rows and numbers as the table, all pages, for the view that is open; money as decimals with a currency column, times in UTC. No buyer data. Text cells that start with `=`, `+`, `-`, `@`, tab or line break get a leading `'`, so a spreadsheet never runs a product title as a formula. 10 exports a minute per person.

**As built in CM3b (2026-12-16, passed on review).** No migration.
- **Buyer reminders:** `GET`/`PUT`/`DELETE /promotions/v1/me/campaign-reminders/:slug` (`CampaignRemindersController` / `CampaignRemindersService` sharing `resolvePublicCampaignStatus`), storefront BFF `/api/campaigns/[slug]/reminder`, and `<RemindMeButton>` client leaf on scheduled campaign landing pages. `<CampaignCountdown>` refreshes once after 0–5 s at 0, then every 30 s up to 5 more times while `targetAt`/`mode` are unchanged.
- **Sending & notices:** `sendCampaignReminders` in `campaign-sweeper.ts` batches up to 500 with `FOR UPDATE OF r SKIP LOCKED` once `starts_at <= now - 60s` and writes one `DomainEvent.CAMPAIGN_REMINDER_DUE` outbox row per buyer; `campaign-dispatch.ts` maps to `buyer.campaign_started` (in-app bell + Web Push, never email/SMS) with `pushExpiresAt` checked in `notification-dispatch-processor.ts` (dropped if expired, `TTL` capped at `min(86400, remainingSec)`). `clearBuyerData` in `@shopnetic/payments` deletes `campaign_reminder` rows on anonymize.
- **Results & CSV:** `CampaignResultsService` (`getForAdmin`, `exportCsvForAdmin`, `getForSeller`, `exportCsvForSeller`) runs one shared SQL/BigInt aggregation over `campaign_use` + `order_line` + `campaign_entry` (`live_from IS NOT NULL`), excluding reversed uses from orders/units/sales/discount/platformPaid and counting them in `cancelledUnits`. Exposed on `/admin/v1/campaigns/:id/results(+/export)` and `/seller/v1/campaigns/:id/results(+/export)` (10/min rate limit), proxied for CSV streaming in `apps/admin` and `apps/seller`, with `safeCsvText` formula neutralization in `@shopnetic/contracts` and `<CampaignResults>` / `<SellerCampaignResults>` UIs.

**Fixed after the review check (2026-12-16, passed on review):** the bell notice opens the campaign page (`campaignSlug` was missing in `notificationPayloadSchema`) and says "… has started"; a push held back by quiet hours keeps its end time; unknown, draft and cancelled campaigns answer 404 (no `loading.tsx`, only the products of a live campaign load behind a skeleton); "Remind me" waits until the sign-in state is known; only the landing page repeats the refresh at 0 (`retryRefresh`), product page and home hero refresh once.

### 4.2d CM4 rules in detail (CM-T42 – CM-T50, 2026-12-16)

- **CM-T42 What each slot takes.** The same rules are checked in the admin form and in the API:

| Slot | Shown at one moment | Can point to | Image |
| --- | --- | --- | --- |
| Home hero | up to 5, in admin's order | campaign, category, link inside the site | needed; a campaign's own banner is used when none is uploaded |
| Home rail | up to 4, in admin's order | 4–12 hand-picked products, category, campaign | none |
| Category banner | 1 per category | campaign, category (not itself), link inside the site | as home hero |
| Search "Featured" | 1 per category or keyword | 1–4 hand-picked products | none |

  The title is needed, except when the target is a campaign or category: then its name is used. The end date is optional.
- **CM-T43 Too many at once.** Saving is refused when at any moment of the item's dates there would be more items than the table allows: 409 `SLOT_FULL` (hero, rail) or `SLOT_OVERLAP` (category banner, Featured), naming the items in the way. Two Featured rows overlap when they have the same category (or both none) and share a keyword (or both have none). Checked under one lock per slot, so two admins cannot both take the last place. A hidden item (CM-T44) still takes its place.
- **CM-T44 On or hidden.** An item is on from its start until its end. It is left out, without an error page, when its target cannot be shown: campaign not public, ended or cancelled (a rail also needs it `live`); category archived, inactive or under such a category; no product left to show. Products that are not active, have no buyable offer or are out of stock are left out one by one. Admin sees the reason next to the item ("Hidden: the campaign has ended", "3 of 8 products can be shown"). One shared function decides "on" for the storefront and the admin list.
- **CM-T45 Links.** Only a path inside the site, without host or language: `/en/c/mugs` is saved as `/c/mugs`; `//host`, a backslash, another host, `/api/…` and control characters are refused. The storefront adds the language.
- **CM-T46 Home page.** (In the redesign, `54` SR-T10, a hero item with a colour and panel picture is the first big home panel and the others are wide pictures below.) Hero items replace today's hero; with none, today's hero shows. Every slide is one link: image (16:5, on phones 3:2), title under it, and the campaign countdown (CM-T32) when it points to a campaign. Arrows, dots and swipe; it never moves by itself. With one slide there are no controls. The first image loads first, the others later; the page keeps one `h1`. Curated rails stand above the automatic ones, products in admin's order; a category rail takes its 12 best sellers in stock, a campaign rail the first 12 of its landing page. Category and campaign rails have "View all". Prices on the cards come from the search document, as in the automatic rails.
- **CM-T47 Category banner.** On the category page, first page without filters. A child without its own banner shows the nearest parent's. If the banner points to the page it stands on, it is a picture without a link. Admin reaches it also from the category's actions ("Banner").
- **CM-T48 Search "Featured".** One row of up to 4 cards above the results, labelled "Featured", on the first page with the default sort and no brand, price or stock filter. A keyword row shows when the whole search text equals a keyword (lower case, single spaces, no accents). A category row shows without search text, on that category's page and its children and on search narrowed to it; the nearest category wins. A row with both needs both. With search text: keyword and category first, then keyword. The normal results, their order and count do not change, so a product can be in both. A keyword row also shows when there are no results. 1–20 keywords of 2–50 characters.
- **CM-T49 Freshness and failure.** Slot data is at most 60 seconds old (`neverOlder`). The home page is rendered on each request for this, because a stored page would show an ended sale to the first visitor after a quiet time; its other data stays cached as today. A slot request that fails or takes over 2 seconds gives today's page: never an error, never an empty hole.
- **CM-T50 Admin "Slots".** `campaign:manage`, next to Campaigns. One tab per slot, with Active / Scheduled / Ended. Create and edit in a form with image and product preview. Hero and rails: order by drag, and by up / down buttons. An item that has started cannot be deleted, only ended now; one that has not started can be deleted. Ended items are read-only. Edit uses the `updated_at` guard; changing the order does not touch `updated_at`. Every change is in the audit log. Images follow CM-T28 and go under `slot/<uuid>/…`.

**As built in CM4 (2026-12-16, agy started, Claude finished; passed on review).** No migration: `promotion.slot_item` is from CM0.

- **Rules** are in `packages/contracts/src/slots.ts` (`slotItemCreateBodySchema`, `normalizeInternalSlotUrl`, `normalizeSlotKeyword`), used by the admin form and the API. The API adds what needs data: the target exists, the stored image is a real one under `slot/`, the end is not in the past.
- **Admin API** `/admin/v1/slots`: list (`slot`, `state`), create, `PUT /order`, `PUT /:id`, `POST /:id/end-now`, `DELETE /:id`, `POST /image-upload-url`. 409 `SLOT_FULL` / `SLOT_OVERLAP` carry one field issue `slot` / `in_the_way` per item in the way, with its name. Audit actions `slot_item.created`, `.updated`, `.reordered`, `.ended`, `.deleted`. An edit with an end in the past is refused: "End now" is for that.
- **On or hidden** is one function, `evaluateSlotVisibility` in `slots-visibility.ts`, for the admin list and the storefront. Extra reason next to CM-T44: "there is no image" (campaign banner removed later). An item's own phone image is never mixed with a campaign's banner.
- **Public API** `/catalog/v1/slots/home`, `/slots/category/:slug`, `/slots/featured`. If search is down, only the rails and the Featured row are left out; hero and banner still show.
- **Storefront** reads slots with `readSlot` (2 seconds, at most 60 seconds old, otherwise `null` and today's page). Featured products are loaded together with the results, so the row never pushes them down later. The home page answers 404 for an unknown language before it loads anything.
- **Admin screen** shows one state at a time; a new order is put into the whole list, so scheduled items keep their place. The category action "Banner" opens that category's banner, or a new one for it.

### 4.3 Jobs and events (CM-T10 – CM-T12)

- **CM-T10** `campaign-sweeper` (every minute): status moves (`open` → `scheduled` at applications close, → `live` at start, → `ended` at end), reindex the entries' products at each edge (outbox `campaign.offer_price_changed`, see CM2b), send reminders at start.
- **CM-T11** Price history writer in the offer service and `sale-window-sweeper` (CM-T3).
- **CM-T12** Notifications: seller — invited, application approved / rejected, campaign starts, entry sold out, removed by admin; admin bell — applications waiting (daily), budget 80 % / 100 %; buyer — "Remind me" at start (CM-P6).

### 4.4 Screens (CM-T13 – CM-T16)

- **CM-T13** Admin "Campaigns": list (status tabs), create / edit (type, dates, min discount, split, budget, category scope, banners), applications queue (approve / reject with reason, bulk), invite offers (search by seller / product), live view with budget bar, results (CM-P10), cancel campaign (audited).
- **CM-T14** Admin "Slots": per slot a schedule list with preview, drag order, dates; category banner on the category edit screen; search featured by category / keyword.
- **CM-T15** Seller portal "Campaigns": open campaigns with rules, apply with offers (price check against the reference price shown live), invitations to accept, my entries with status, results.
- **CM-T16** Storefront: `/campaigns/[slug]` landing page (server rendered, metadata + JSON-LD, banner, countdown, category filter, sort, sold-out states), home hero carousel and curated rails, category banner, search "Featured" row, badges on cards / product page / cart ("12.12 Sale", "Flash sale ends in …", "x % claimed"), "Remind me" button.

### 4.5 Testing rules (CM-T17)

Pricing function unit tested with section 3; integration tests for deal quantity races (two buyers, last unit), budget stop, and cancellation return on a scratch database; search document test for badges; every batch typecheck, lint, tests clean, UI tests in Chrome on review, loading/error/offline sweep.

## 5. Batches

Each batch is built, stopped, committed by the owner, refreshed on review and verified by Claude before the next one. 7 batches (estimate in `21` was 3) because of price history, the slots screens, CM2 split in two on 2026-12-15 and CM3 split in two on 2026-12-16. agy started CM2a and Claude finished it; Claude built CM2b; from CM3 on agy builds and Claude verifies.

| Batch | Contents | Needs |
| --- | --- | --- |
| CM0 | Foundation: migrations CM-T1–T5, price history writer (CM-T3, CM-T11), contracts, permissions (`campaign:manage` Admin / Super Admin, `seller:campaigns:join` granted to shop owners). | — |
| CM1 | Admin campaigns (create, edit, cancel) and seller side (apply, invitations, withdraw), applications queue, reference price rule, sweeper status moves, seller notifications. No buyer pricing yet. | CM0 |
| CM2a | Money: pricing function and funding split (CM-T6, T7, T18–T21), holds, uses, deal quantity, buyer limit (CM-T8, T22–T24), budget (CM-T9, T25), cancellation (CM-T26), 30-day rule with campaign prices (CM-T27). Cart, checkout and order pages show the campaign price. | CM1 |
| CM2b | Display and upkeep: product page, buy box, shop page, search price and badge text, reindex and buy box at every start / end / sold out / budget stop, seller offer list, seller "sold out" notice, admin bells 80 % / 100 %. | CM2a |
| CM3a | Banner upload in the campaign form, campaign landing pages, countdowns, "x % claimed", price state for admin and seller (section 4.2b). | CM2b |
| CM3b | "Remind me" (CM-P6), landing page refresh at start and end (CM-T36), campaign results for admin and seller with CSV (CM-P10). Rules in section 4.2c. | CM3a |
| CM4 | Slots: admin slot screens and storefront home hero, curated rails, category banner, search "Featured" row with fallback (section 4.2d). Manual tests for all campaign batches in `Manual_UI_tests.txt` and `41`. | CM3b |

## 6. UI Tests Specification

Use review with admin@ (campaign:manage), service@ (no access), seller@ (Apex), fx-seller-113@, buyer@ and a second buyer. Ask Claude to move campaign dates on review instead of waiting.

### Group A — Admin campaigns (CM1)

- A1 Create an Event: required fields, end before start, split over 100 %, min discount 0 → one message per field; save draft, open for applications.
- A2 Flash type: longer than 24 hours refused; deal quantity required on entries.
- A3 Applications queue: approve, reject with reason (seller notified), bulk approve; cancel campaign → entries end, audited.
- A4 Invite an offer → seller sees the invitation; accepted → approved entry.
- A5 After a seller took part, the edit form shows the lock message and only name, description and budget can change.

### Group B — Seller side (CM1)

- B1 Open campaigns list with rules; apply with 2 offers; a price above the allowed maximum shows "Must be $17.10 or less (10 % below your lowest price in 30 days)".
- B2 An offer already in an overlapping campaign cannot be added.
- B3 Withdraw before start works; after applications close the price and quantity are locked; after start withdraw is gone.
- B4 An application or invitation left undecided at the start shows "Expired" and the seller gets a bell.
- B5 service@ and a seller without the permission see no Campaigns page.

### Group C — Buyer pricing (CM2a, CM2b)

- C1 (CM2b) Campaign live → product page, search card, shop page and cart show the campaign price, the struck own price and the badge; the buy box uses it.
- C1a (CM2b) Keep a product page open while someone buys the last deal unit → within a few seconds it shows the own price and "Sold out at deal price" without a reload (or the next cheapest seller); the search card says the same.
- C1b (CM2b) Seller "My offers": "In campaign … at USD …" under the price; after the last unit "Sold out at the deal price in …" and one bell. Cancel that order and sell it again the same day → no second bell.
- C2 Section 3 example: invoice and admin order page show the discount split; seller balance and commission $1.65; `/ledger` promotion expense $1.50; budget bar moves.
- C3 Coupon without "also on sale items" does not apply to the campaign item; with it on, it does; points apply; a volume price lower than the campaign price wins.
- C4 Flash: last unit — two buyers check out at once → one gets it, the other sees "Sold out at deal price" with the normal price; per-buyer limit 2 → third unit refused with a message.
- C5 Cancel a parcel before pickup while live → units and budget come back, a sold-out offer is on sale again; after the end → only the budget amount comes back.
- C6 Budget at 80 % → admin bell "Campaign budget 80% spent" within a minute, once; at 100 % → bell "Campaign budget used up" and entries without "continue on my own" go back to normal price, the others keep it at the seller's cost; admin raises the budget → the stopped entries are on again.
- C7 Cart with 3 units when 1 is left at the deal price → "Only 1 left at the deal price", checkout blocked until the quantity is 1.
- C7a At the Delivery step, another buyer takes the last unit; continue to review → "The deal is sold out…" with the old and new total, the items are held at the normal price and "Place your order" works.
- C7b Limit 3, 2 already bought → 2 in the cart says "You can buy 1 at the deal price" and blocks; cancel the first parcel → 2 are allowed again.
- C7c Checkout step 4: line at the campaign price with the old price struck through and no second "Discount" row for it.
- C8 After a campaign at $15.00 ended, applying with the same offer to a new campaign within 30 days uses $15.00 as the lowest price.
- C9 Seller raises the normal price after approval → the buyer still pays the campaign price and the platform part does not grow.

### Group D — Storefront (CM3a, CM3b)

- D1 (CM3a) `/campaigns/12-12-sale`: banner, countdown, filters, sort; page title, description and canonical set; ended campaign shows "This sale has ended" with links.
- D1a (CM3a) Scheduled campaign → banner and "Starts in …", no products; draft, open and cancelled → not found page.
- D1b (CM3a) Admin uploads a desktop and a mobile banner (preview, progress, replace, remove); a PDF, a 6 MB image and a small image each show their own message; the mobile image shows at 390 px.
- D2 (CM3a) Badges and countdown on cards and product page; countdown reaches 0 → the product page shows the own price by itself, cards say "Ended".
- D2a (CM3a) Flash with 50 units, 10 sold → "20 % claimed" on the product page, landing page and cart line; last unit sold → "Sold out at deal price" and the card moves to the end of the landing page.
- D2b (CM3a) Budget $20.00 and an offer where one unit costs Shopnetic $28.50 → admin sees the warning before approving; once live, admin and seller see that the price is off because of the budget.
- D3 (CM3b) Scheduled campaign: "Remind me" as a guest → sign-in, then back on the page; signed in → "Reminder set", still set after a reload; press again → removed.
- D3a (CM3b) At the start → one bell "… has started" within about 2 minutes, and a push if the browser allowed it; the link opens the landing page with products. A removed reminder and a cancelled campaign ring nothing.
- D3b (CM3b) Landing page open over the start → products appear without a reload, within about 2 minutes; over the end → "This sale has ended".
- D3c (CM3b) Notification settings show the campaign reminder with bell and push; push turned off → only the bell.
- D4 (CM3b) Results: section 3 example gives 1 order, 1 unit, $15.00 sales, $5.00 discount, $1.50 platform, $3.50 seller; platform paid equals the budget bar. Admin sees all sellers and can switch to "By seller"; a seller sees only their own entries and no budget.
- D4a (CM3b) Cancel the parcel before pickup → the numbers go down and "Cancelled units" goes up; an offer without sales shows 0.
- D4b (CM3b) CSV of each view equals the table, also with more than one page.

### Group E — Slots (CM4)

- E1 Home hero with 3 banners in order; a banner past its end date disappears within a minute; no banners → today's home page.
- E1a Hero: arrows, dots, swipe and keyboard work, nothing moves by itself; at 390 px the phone image shows; a campaign slide shows the countdown; one banner → no arrows.
- E1b A sixth banner in the same dates → "No free place" naming the others; a fifth rail the same. Drag or up / down changes the order on the home page.
- E1c Cancel or end the campaign behind a slide → the slide is gone, admin sees "Hidden: …".
- E2 Curated rail above the automatic rails; category banner on a parent shows on its children unless a child has its own.
- E2a A rail with hand-picked products, one out of stock → it is left out and admin sees how many can be shown.
- E3 Search "Featured" row for a keyword: up to 4 products labelled "Featured"; other searches unchanged.
- E3a "MUG " finds keyword "mug", "mugs" does not; page 2, another sort or a brand filter → no row; a category row shows on the category and its children.
- E4 Link `https://other.com` or `//other.com` refused; `/en/c/…` saved without the language. Wrong image type, over 5 MB and too small → one message each.
- E5 service@ sees no Slots page; delete, end now, edit and order changes are in the audit log.
- E6 Slots API slow or failing → home, category and search show today's content.

### Group F — Loading, Error & Network Resiliency

- F1 Slow API → skeletons on admin campaign lists, seller campaigns, landing page product grid; tab change shows the skeleton, not old rows.
- F2 500 / malformed → localized message with Try again on each list; apply / approve forms keep their input.
- F3 Offline → offline message on apply, approve, slot save; double click → one request.
- F4 Two admins edit the same campaign → second gets the conflict message (`updated_at` guard).
- F5 390 px: landing page, badges and countdown fit; hero carousel swipes; no sideways scroll; dark mode readable.

## 7. Feature index rows

`FEATURE-INDEX`: "Platform-wide promotions/campaigns admin UI" (Phase 2b #3) moves to Planned, scheduled with this file; new rows for flash sales, merchandising slots and offer price history. Done counts change only when batches ship.

## 8. Not in this phase

Paid placements and sponsored products (CM-D4); campaign-specific commission rates (CM-D8); seller-run flash sales outside platform campaigns (sellers keep their own sale price); games (spin the wheel, quiz — `34`); email campaigns / newsletters; A/B tests of banners; per-region campaigns.

## 9. After CM4 (separate fix, owner 2026-12-15)

Not part of campaigns: seller Messages (`seller/v1/messaging/*`), Returns (`seller/v1/returns/*`) and Catalog health (`seller/v1/analytics/catalog-health`) answer 403 for sellers approved through real onboarding. Their grant is scoped to the shop and the route decorator passes no scope; seeded sellers have global grants, so review does not show it. Fix: check in the service with `assertCan(actor, permission, { sellerId })` as campaigns do, with an HTTP test that uses a shop-scoped grant. Must be done before launch.

**Built and passed on review 2026-12-16.** The permission is now checked where the shop is known: `ReturnsService.sellerIdOf`, `MessagingService.resolveSellerId` and `SellerCatalogHealthController`. The returns photo upload did not look up the shop before; it does now. `apps/api/src/auth/seller-shop-grant.http.test.ts` uses a shop-scoped grant, and fails when any `seller/…` controller uses `@RequirePermission` without a scope.

## Changelog

- 2026-12-16 — Section 9 built and passed on review. The Featured endpoint no longer answers 500 for a NUL character in `q` or `category`.
- 2026-12-16 — CM3 fixes rechecked and CM4 checked on review: passed, phase Shipped. One small open row: the Featured endpoint answers 500 when the search text holds a NUL character (the page itself still works).
- 2026-12-16 — CM3 review findings fixed (H1, M1, M2, L1–L3), recheck pending. Details after "As built in CM3b".
- 2026-12-16 — CM4 built, review pending: admin Slots screen and API, home hero, curated rails, category banner, search "Featured" row, fallback to today's page. No migration. Manual tests T460–T505 for all campaign batches. Details in "As built in CM4".
- 2026-12-16 — CM4 rules written out (section 4.2d, CM-T42–CM-T50), UI tests E1a–E6. agy builds CM4. Nothing built yet.
- 2026-12-16 — CM3b built, review pending: buyer "Remind me" API/BFF/button, landing countdown 30s×5 refresh retry, `sendCampaignReminders` + `buyer.campaign_started` bell/push (`pushExpiresAt` TTL cap/drop), buyer anonymize cleanup, shared `CampaignResultsService` + admin/seller results UI & CSV export (`safeCsvText`). Details in "As built in CM3b".
- 2026-12-16 — CM3b rules written out (section 4.2c, CM-T35–CM-T41), UI tests D3–D4b. agy builds CM3b. Nothing built yet.
- 2026-12-16 — CM3a built, review pending: banner upload (`campaign/`), public campaign API and `/[locale]/campaigns/[slug]` landing page, shared `<CampaignCountdown>`, `x % claimed` on PDP/landing cards/cart line, `priceState` & admin `budgetShortfall`, and nullable campaign slug/type/end-time fields on search documents. Details in "As built in CM3a".
- 2026-12-16 — CM3 split into CM3a and CM3b (owner). CM3a rules written out (section 4.2b, CM-T28–CM-T34), UI tests D1a, D1b, D2a, D2b added. agy builds CM3a.
- 2026-12-16 — CM1, CM2a and CM2b checked on review (A1–A5, B1–B5, C1–C9, F1–F4; F5 only for the seller pages at 390 px; offline and 500 were simulated in the page). Two fixes, rechecked on review the same day: product and shop pages no longer show an old cached price to the first visitor; seller Campaigns pages send a signed-out visitor to sign-in.
- 2026-12-15 — CM2b built, review pending: campaign price, badge and sold-out text on product page, shop page and cards, buy box and search, event at every on / off change, seller offer list and `sold_out` notice, admin budget bells; migration `20270113100000`. Details in "As built in CM2b". UI tests C1a and C1b added.
- 2026-12-15 — CM2a built, review pending: campaign price in cart, checkout and orders, funding split, holds, uses, buyer limit, budget stop and return, cancellation, 30-day rule; migration `20270112100000`. Choices made while building are in "As built in CM2a" (section 4.2a). UI tests C7a–C7c added.
- 2026-12-15 — Owner: past campaign prices count as the lowest price in 30 days (CM-T27). CM2 rules written out (CM-T18–CM-T27), CM2 split into CM2a and CM2b, agy builds from CM2a. Seller 403 fix planned after CM4 (section 9).
- 2026-12-15 — CM1 built, review pending: admin campaigns (create, edit, open, cancel, applications, invitations), seller campaigns (apply, accept, withdraw), sweeper and notices, migration `20270111100000`. Banner upload moved to CM3. No buyer pricing yet. Details in "As built in CM1".
- 2026-12-15 — CM0 built, review pending: migrations `20270110100000`–`20270110100200`, offer price history with its writer, campaign contracts, permissions `campaign:manage` and `seller:campaigns:join`. No screens and no buyer pricing. Details in "As built in CM0".
- 2026-12-11 — Plan written. Owner decisions CM-D1–CM-D8 taken (sellers apply and admin invites; funding split per campaign; flash deal quantity + buyer limit; free curated slots; campaign price is a sale price for stacking; price ≥ min discount below the 30-day lowest; landing pages, badges, reminders; commission after the seller's part). Claude's proposals CM-P1–CM-P10 wait for the owner's OK. Batches CM0–CM4.
- 2026-12-25 — Public campaign products carry `department` (slug, name, colour) for the redesign's tiles (`54` SR-P3).
