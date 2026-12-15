# 49 — Platform campaigns, flash sales and merchandising slots

Status: BUILDING — CM0 (foundation) and CM1 (admin and seller screens) built 2026-12-15, review pending; CM2–CM4 not started. Owner decisions taken 2026-12-11; Claude's proposals in section 1 taken as accepted with the owner's "start" on 2026-12-15.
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
- **CM-T4** `promotion.slot_item`: slot (`home_hero` / `home_rail` / `category_banner` / `search_featured`), position, target (campaign / category / product list / URL inside the site), title and image (`LocalizedText`, keys), category_id or keywords (for category and search slots), starts_at, ends_at, created_by.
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
- **Seller notices** are one type, `seller.campaign_update` (bell only): invited, approved, rejected, removed, started, cancelled, expired. "Sold out" comes with CM2.
- **Moved to CM3:** banner upload (nothing shows a banner before the landing page). The form keeps banner keys that are already stored. Results are in CM3 as planned.

Open for CM2:

- Units held at checkout need their own rows per checkout session (like `coupon_claim`), so the hold sweeper can give back the right number; `held_qty` alone cannot.
- Owner to decide: does a past campaign price count as "lowest price in the last 30 days" for the next campaign? Today it does not.

### 4.2 Pricing (CM-T6 – CM-T9)

- **CM-T6** `effectivePrice(offer, entry?, now)` in `@shopnetic/contracts`: lowest of normal price, active seller sale price, and active campaign price when the entry is live and `sold_qty + held_qty < deal_qty` (flash). Returns which one won and the campaign entry id. Every current caller of `effectivePriceMinor` moves to it (cart, revalidation, checkout, buy box, search document, seller views).
- **CM-T7** Funding at placement: the line's unit price stays the normal price; the campaign discount is split into `platform_discount_minor` (platform share) and `seller_discount_minor` (seller share), so commission (CM-D8), invoices (`46`), refunds (CP-D8) and returns (`47`) work unchanged. The line is marked as a sale item for CP-D6.
- **CM-T8** Deal quantity and buyer limit: checked and held in the checkout hold transaction (row lock on the entry), committed at placement, released by the hold sweeper and by cancellations while live (CM-P8). Errors 409 `DEAL_SOLD_OUT`, `DEAL_LIMIT_REACHED` with the line ids.
- **CM-T9** Budget: platform part added to `spent_minor` at placement in the same transaction; at ≥ 80 % an admin bell once; at 100 % entries switch per CM-P4. Cancellations before pickup give the budget back (same as coupons CP-D8).

### 4.3 Jobs and events (CM-T10 – CM-T12)

- **CM-T10** `campaign-sweeper` (every minute): status moves (`open` → `scheduled` at applications close, → `live` at start, → `ended` at end), reindex the entries' products at each edge (outbox `offer.updated`), send reminders at start.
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

Each batch is built, stopped, committed by the owner, refreshed on review and verified by Claude before the next one. 5 batches (estimate in `21` was 3) because of price history and the slots screens.

| Batch | Contents | Needs |
| --- | --- | --- |
| CM0 | Foundation: migrations CM-T1–T5, price history writer (CM-T3, CM-T11), contracts, permissions (`campaign:manage` Admin / Super Admin, `seller:campaigns:join` granted to shop owners). | — |
| CM1 | Admin campaigns (create, edit, cancel) and seller side (apply, invitations, withdraw), applications queue, reference price rule, sweeper status moves, seller notifications. No buyer pricing yet. | CM0 |
| CM2 | Buyer pricing: `effectivePrice` everywhere (CM-T6), funding split on order lines and ledger (CM-T7), deal quantity holds and buyer limit (CM-T8), budget (CM-T9), search reindex at edges. | CM1 |
| CM3 | Storefront: banner upload in the campaign form, campaign landing pages, badges and countdowns, sold-out states, "Remind me", campaign results for admin and seller (CM-P10). | CM2 |
| CM4 | Slots: admin slot screens and storefront home hero, curated rails, category banner, search "Featured" row with fallback. Manual tests in `Manual_UI_tests.txt`. | CM3 |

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

### Group C — Buyer pricing (CM2)

- C1 Campaign live → product page, search card and cart show the campaign price and badge; the buy box uses it.
- C2 Section 3 example: invoice and admin order page show the discount split; seller balance and commission $1.65; `/ledger` promotion expense $1.50; budget bar moves.
- C3 Coupon without "also on sale items" does not apply to the campaign item; with it on, it does; points apply; a volume price lower than the campaign price wins.
- C4 Flash: last unit — two buyers check out at once → one gets it, the other sees "Sold out at deal price" with the normal price; per-buyer limit 2 → third unit refused with a message.
- C5 Cancel an order while live → units back to the deal quantity and the budget; after the end → not.
- C6 Budget at 80 % → admin bell; at 100 % → entries without "continue on my own" go back to normal price.

### Group D — Storefront (CM3)

- D1 `/campaigns/12-12-sale`: banner, countdown, filters, sort; page title, description and canonical set; ended campaign shows "This sale has ended" with links.
- D2 Badges and countdown on cards and product page; countdown reaches 0 → price changes after refresh without errors.
- D3 "Remind me" as a guest → sign-in prompt; signed in → bell at the start (and push if allowed).
- D4 Results page: admin sees all sellers, a seller sees only their entries; CSV numbers equal the table.

### Group E — Slots (CM4)

- E1 Home hero with 3 banners in order; a banner past its end date disappears; no banners → today's home page.
- E2 Curated rail above the automatic rails; category banner on a parent shows on its children unless a child has its own.
- E3 Search "Featured" row for a keyword: up to 4 products labelled "Featured"; other searches unchanged.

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

## Changelog

- 2026-12-15 — CM1 built, review pending: admin campaigns (create, edit, open, cancel, applications, invitations), seller campaigns (apply, accept, withdraw), sweeper and notices, migration `20270111100000`. Banner upload moved to CM3. No buyer pricing yet. Details in "As built in CM1".
- 2026-12-15 — CM0 built, review pending: migrations `20270110100000`–`20270110100200`, offer price history with its writer, campaign contracts, permissions `campaign:manage` and `seller:campaigns:join`. No screens and no buyer pricing. Details in "As built in CM0".
- 2026-12-11 — Plan written. Owner decisions CM-D1–CM-D8 taken (sellers apply and admin invites; funding split per campaign; flash deal quantity + buyer limit; free curated slots; campaign price is a sale price for stacking; price ≥ min discount below the 30-day lowest; landing pages, badges, reminders; commission after the seller's part). Claude's proposals CM-P1–CM-P10 wait for the owner's OK. Batches CM0–CM4.
