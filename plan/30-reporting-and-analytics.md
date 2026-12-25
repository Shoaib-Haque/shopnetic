# 30 — Reporting & Analytics (Admin & Seller)

Status: SHIPPED 2026-12-10 — owner decisions RP-D1–RP-D10 taken 2026-12-09; RP0–RP3 built 2026-12-09–2026-12-10; RP0–RP3 with RP2-fix, RP3-fix and RP3-fix2 passed on review 2026-12-10.
Related: `05-features-seller.md`, `06-features-admin.md`, `13-payments-and-payouts.md`, `42-order-lifecycle.md` (ledger, escrow), `44-stripe-payments.md` (captures, refunds, fees, chargebacks, reconciliation issues), `45-payouts.md` (payouts, reserve, statements), `33-tax-and-vat-engine.md` (tax), `46-invoices.md` (credit note split), `31-background-jobs-and-queues.md`, `03-users-and-rbac.md`.

Shorthand in this file: **RP-D** = owner decision, **RP-T** = technical decision taken by Claude, **RP0…RP3** = build batches, **paid moment** = card captured (payment capture succeeded) or cash collected at a COD delivery, **rollup** = a row in a `report` summary table, **day** = a UTC calendar day.

This phase is the plan/30 MVP: sales, orders, top products, refunds, money and operations for sellers and admins, with CSV. The earlier draft (traffic, funnel, engagement, cohorts, warehouse) is kept in section 9 for later phases.

## 0. Owner decisions (2026-12-09)

| ID | Decision |
| --- | --- |
| RP-D1 | **Scope, one phase:** seller sales, seller money, admin platform reports (sales + money), admin operations. Built only now that coupons, Stripe, tax, payouts and invoices are closed, so the numbers are final money numbers. |
| RP-D2 | **Timing: paid date, refund date.** A sale counts on its paid moment; a refund on its own success date; a cancellation on its cancel date. Closed days never change. "Orders placed" is shown as a separate, labeled count by placed date. |
| RP-D3 | **Daily rollup tables.** Report pages read only the `report` schema tables, never the order / payment / ledger tables. Exception: the "right now" queue counts on the operations tab (cheap counts). |
| RP-D4 | **New permission `report:finance:read`** for platform money (commission, platform discounts, card fees, chargebacks, tax, payouts): Admin and Super Admin. Sales, products, sellers, categories and operations stay on `report:read`. Service Admin gets neither. |
| RP-D5 | **Days are UTC** (same as payouts, statements, invoices). Weeks run Monday to Sunday. Every page says "Days in UTC". |
| RP-D6 | **Charts with Tremor**, wrapped in `@shopnetic/ui` (apps never import Tremor directly, CODING-RULES D1). |
| RP-D7 | **Compare with the previous period and the same period last year** on every tile. |
| RP-D8 | **CSV on click, streamed**, range up to 366 days. No XLSX, no async export, no email digests in this phase. (XLSX and a weekly seller email came later: `53` SD4.) |
| RP-D9 | **No buyer data** in any report or CSV: products, sellers, categories and counts only. |
| RP-D10 | **USD only** for now: every rollup row carries `currency`; pages show USD. Multi-currency later. |

## 1. Who sees what

| Who | Where | Permission | Reports |
| --- | --- | --- | --- |
| Seller (own shop only) | Seller portal: dashboard tiles, new "Reports" page | seller session, own `sellerId` only (same guard as `/seller/v1/balance`) | Sales, Products, Money |
| Admin, Super Admin | Admin dashboard, new "Reports" page | `report:read` | Sales (whole platform or one seller / category), Sellers, Categories, Products, Operations |
| Admin, Super Admin | same, extra tab and tiles | `report:finance:read` | Money |
| Service Admin, delivery staff | — | — | none (menu item hidden, API 403) |

## 2. Measures (RP-T1, the single definition used everywhere)

Parcel = `orders.sub_order`. All money in minor units (BigInt).

| Measure | Definition | Dated by |
| --- | --- | --- |
| Paid parcels | parcels with a succeeded capture (card) or a cash collection (COD); a parcel counts once | paid moment |
| Orders | distinct orders with at least one paid parcel that day (admin only; a seller sees parcels as orders) | paid moment |
| Units | sum of line `qty` of paid parcels | paid moment |
| Item sales | `items_subtotal_minor`: item prices after sale and volume prices, before Buy X get Y deals, spend tiers, coupons and points (confirmed in checkout by RP0; deal discounts are stored in the seller / platform discount columns) | paid moment |
| Shipping charged | `shipping_minor` | paid moment |
| **Gross sales** | item sales + shipping charged | paid moment |
| Seller-funded discounts | `seller_discount_minor + seller_shipping_discount_minor` | paid moment |
| Platform-funded discounts | `platform_discount_minor + platform_shipping_discount_minor + points_discount_minor` | paid moment |
| Tax collected | `tax_minor` (never part of sales) | paid moment |
| Buyer paid | `total_minor`; must equal gross − all discounts + tax (tested) | paid moment |
| Commission | `commission_minor` | paid moment |
| Refunds | count and `amount_minor` of succeeded refunds, split into items / shipping / tax exactly like the credit note snapshot (`packages/payments/src/documents`, reuse, do not copy); refunded units = line qty of the refunded parcel (items) | refund success |
| **Net sales** | gross sales − seller-funded discounts − refunds without tax | mixed: each part on its own date |
| Average order | gross sales ÷ orders (admin) or ÷ paid parcels (seller); "—" when 0 | — |
| Cancellations | parcels cancelled, split by who (buyer, seller, admin, system) | cancel date |
| Orders placed | parcels / orders placed (operational count, labeled "Placed") | placed date |
| Card fees | `payment_capture.fee_minor` | paid moment |
| Chargebacks | count, amount and fee of chargebacks opened; losses when closed lost | opened / closed date |
| Tax refunded | tax part of refunds | refund success |
| Payouts sent | seller payouts sent (Stripe transfer or outside Stripe), minus reversed | payout date |
| Reserve | held and released amounts (`reserve_hold`) | hold / release date |
| Platform net | commission − commission reversals − platform-funded discounts − card fees − chargeback losses and fees | mixed |

Seller money (Money tab) shows, per period: commission paid, refunds, payouts sent, reserve held / released, owed offsets, and the closing Pending / Available / Reserve from the same source as `/balance` (ledger), so the Money tab and `/balance` and the monthly statement agree.

## 3. Technical design (RP-T, taken by Claude)

### 3.1 Tables (RP-T2)

New Postgres schema `report` (add to the Prisma `schemas` list). Additive measures only, so any range is a `SUM`. Primary keys make rewrites idempotent.

| Table | Key | Measures |
| --- | --- | --- |
| `report.daily_seller` | day, seller_id, currency | every measure of section 2 for that seller, cancellations by who, placed counts |
| `report.daily_product` | day, seller_id, product_id, variant_id, currency | units, item sales, refunded units, refunded item amount; `category_id` (product's category when rolled up) |
| `report.daily_platform` | day, currency | the section 2 measures for the whole platform incl. orders (distinct), card fees, chargebacks, tax collected / refunded, payouts sent, platform net parts |
| `report.daily_seller_money` | day, seller_id, currency | ledger amounts on the seller's accounts by journal type (commission, refund, reserve_hold, reserve_release, owed_offset, payout_transfer, payout_transfer_reversal, payout_outside, release) |
| `report.daily_ops` | day | sellers applied, sellers approved + total hours to approve, KYC documents reviewed + total hours, disputes opened / resolved + total hours, fraud reports opened / resolved, reviews hidden, parcels flagged late |
| `report.rollup_day` | day | `computed_at`, `final` (bool), `final_at`, `ledger_ok` (bool, null until checked) |

Indexes needed by the rollup on the source tables (expand-only, `CREATE INDEX IF NOT EXISTS`): `payment.payment_capture(succeeded_at)`, `payment.payment_refund(succeeded_at)`, `payment.cash_collection(created_at)`, `orders.sub_order(cancelled_at)`, `orders.order(placed_at)` — RP0 checks which already exist.

### 3.2 Rollup job (RP-T3)

- Queue `report-rollup`, BullMQ repeat every 15 minutes in `apps/workers` (pattern: the tax-record sweep).
- Each run recomputes **today and yesterday** (UTC): for each day, in one transaction, delete that day's rows in all daily tables and insert the fresh ones (idempotent). Then upserts `rollup_day`.
- **Backfill by the same job** (like the invoice sweep, INV-D10): days with no `rollup_day` row between the first paid moment in the database and yesterday are computed oldest first, at most 31 days per run. No separate script is needed after deploy.
- Rebuild command for fixes and checks: `pnpm --filter @shopnetic/workers report:rebuild --from=YYYY-MM-DD --to=YYYY-MM-DD [--dry-run]` (dry run prints per-day totals and changes nothing; a real run rewrites those days and clears their `final`).
- Never a float; never reads a buyer name, email or address.

### 3.3 Final days and the ledger check (RP-T4)

- A day becomes **final** when it is at least 2 days old and the ledger check passes. Until then pages mark it "Provisional".
- Ledger check for a day: rollup totals must equal the ledger journals created that UTC day, by type: sales (`sale` + `cod_sale`: card, cash and the wallet part, `wallet_reserved`), commission (`commission` − `commission_reversal`), refunds (`refund`: back to the card and to the buyer wallet), card fees (`card_fee`), payouts (`payout_transfer` + `payout_outside` − `payout_transfer_reversal`). RP1 confirms each mapping in `packages/payments/src/ledger/journals.ts`; if a measure cannot be matched one to one, STOP and ask (do not loosen the check).
- A cash-on-delivery part the wallet paid in full takes no cash at the door: the rollup counts it as paid on the day of its `cod_sale` journal (plan/51 DG-T61, 2026-12-22).
- On a mismatch: the day stays provisional, `ledger_ok = false`, and one reconciliation issue of new kind `report_ledger_mismatch` (`our_ref` = the day) with expected and actual per measure, using the existing issue writer. The next run that finds it equal sets `final` and resolves the issue. Shown on the existing admin Reconciliation page (label, hint, filter option).

### 3.4 API (RP-T5)

Contracts first (`packages/contracts/src/reports.ts`). Query for every report: `from`, `to` (dates, `to - from` ≤ 366 days, `from ≤ to`), `granularity` (`day | week | month | quarter | year`), optional filters. Response `{ data, meta }`:
- `range`, `granularity`, `daysInUtc: true`, `provisional: boolean` (any day in the range not final);
- `tiles`: `{ key, value, previous, lastYear }` (`previous` = same length just before; `lastYear` = same dates one year back; `null` when no rollup days exist there);
- `series`: one bucket per granularity step with the measures (empty buckets as zeros);
- lists: `{ rows, nextCursor }`, sorted by gross sales (or units), 25 per page.

| Endpoint | Guard | Notes |
| --- | --- | --- |
| `GET seller/v1/reports/sales` | own seller | tiles + series for the shop |
| `GET seller/v1/reports/products` | own seller | per product / variant: units, item sales, refunded units, net |
| `GET seller/v1/reports/money` | own seller | from `daily_seller_money` + closing balances |
| `GET admin/v1/reports/sales?sellerId=&categoryId=` | `report:read` | platform, or one seller, or one category subtree (ltree) |
| `GET admin/v1/reports/sellers` | `report:read` | per seller list |
| `GET admin/v1/reports/categories?parentId=` | `report:read` | per category, top level first, drill by parent |
| `GET admin/v1/reports/products?sellerId=&categoryId=` | `report:read` | per product |
| `GET admin/v1/reports/operations` | `report:read` | `daily_ops` series + live "right now" counts (KYC pending, proposals pending, fraud reports open, disputes open, parcels late) |
| `GET admin/v1/reports/money` | `report:finance:read` | platform money tiles + series |
| `…/export` under each of the above | same guard | `text/csv`, streamed, header row, money as decimal strings with a `currency` column, filename `shopnetic-<report>-<from>-<to>.csv`; rate limit 10 per minute |

Errors: bad range → 422 `VALIDATION_ERROR` with fields; seller asking another seller's data is impossible (the seller id comes from the session); unknown seller / category id → 404.

### 3.5 UI (RP-T6)

- Server components fetch; range and granularity live in the URL (`?from=&to=&g=`), so a view can be shared. Client leaves: range picker, chart, CSV button.
- Range picker presets: last 7 / 30 / 90 days, this month, last month, this quarter, this year, custom. Default last 30 days by day.
- Tile: value, change vs previous (% and arrow, "—" when there is nothing to compare), change vs last year, info text with the measure's definition from section 2.
- Chart: Tremor area chart (gross sales and net sales) or bar chart (units, counts) via `@shopnetic/ui`; a visually hidden table for screen readers; works in light and dark.
- Table under each chart with Download CSV (spinner, blocked double click). "Days in UTC" and a "Provisional" badge with a tooltip when `provisional`.
- **Seller:** nav "Reports" under Sales: tabs Sales, Products, Money. Dashboard: 4 tiles for the last 30 days (gross sales, paid parcels, units, refunds) linking to Reports, above the catalog health block.
- **Admin:** the stub dashboard becomes real: last 30 days tiles (gross sales, orders, net sales, refunds; with `report:finance:read` also commission and platform net) and the operations "right now" counts. Nav "Reports": tabs Sales, Sellers, Categories, Products, Operations, Money (only with `report:finance:read`). A seller row opens Sales filtered to that seller (chip with the shop name, clear button); the admin seller window gets a "Reports" link.
- Loading: skeleton tiles and chart; errors: localized message with Try again; offline: offline message; empty range: "No sales in this period".

### 3.6 Other technical points

- RP-T7 Permissions: add `REPORT_FINANCE_READ: 'report:finance:read'` to `packages/auth`, give it to ADMIN and SUPER_ADMIN bundles, seed it (permissions seed), document in plan/03.
- RP-T8 Charts (RP-D6): RP0 first checks `@tremor/react` against React 19.2, Next 16 and Tailwind 3.4 (install in `@shopnetic/ui` only, pinned). If it does not work cleanly, use Tremor's copy-in chart components (built on Recharts) inside `@shopnetic/ui` instead; either way apps import only `@shopnetic/ui` (`AreaChart`, `BarChart`, `ChartTooltip`). Report which one was used.
- RP-T9 Performance: a 366-day range reads at most 366 × sellers rows; list endpoints group in SQL. Target under 300 ms for the admin Sales tab on review data.
- RP-T10 Restatement: none (RP-D2). If the rollup logic changes, `report:rebuild` rewrites the affected days.

## 4. Batches

Each batch is built, stopped, committed by the owner, refreshed on review and verified by Claude before the next one. Shared rules for Gemini: `tmp/agy-reports/RULES.md`.

| Batch | Contents | Needs |
| --- | --- | --- |
| RP0 | Foundation: Tremor check + chart wrappers in `@shopnetic/ui` (RP-T8), `report:finance:read` + seed (RP-T7), contracts `reports.ts` (RP-T5), migration: `report` schema, tables, source indexes (RP-T2), and the `report_ledger_mismatch` issue kind in its own migration. Brief: `tmp/agy-reports/RP0.md`. | — |
| RP1 | Rollup: `report-rollup` job with backfill, `report:rebuild`, final days and the ledger check with the issue (RP-T3, RP-T4), Reconciliation page label. Brief: `tmp/agy-reports/RP1.md`. | RP0 |
| RP2 | Seller: API + BFF + Reports page (Sales, Products, Money) + dashboard tiles + CSV. Brief: `tmp/agy-reports/RP2.md`. | RP1 |
| RP3 | Admin: API + BFF + dashboard + Reports page (Sales, Sellers, Categories, Products, Operations, Money) + seller drill + CSV. Brief: `tmp/agy-reports/RP3.md`. | RP1 |

### RP0 as built (2026-12-09, built by Gemini)

- **Charts (`@shopnetic/ui`, RP-T8):** Checked `@tremor/react@3.18.7`, which specifies peer dependency `react: ^18.0.0` (mismatching React `19.2.8`). Per `RP0.md`, removed `@tremor/react` without forcing and installed pinned `recharts@2.15.4` in `packages/ui/package.json` to implement Tremor-style wrappers in `packages/ui/src/components/charts.tsx` (`AreaChart`, `BarChart`, `ChartTooltip`, `ChartDataTable` with `sr-only` screen-reader table, semantic `tokens.css` colors for light and `.dark`). Verified via component tests (`charts.test.tsx`) and a temporary Next 16 build page (removed).
- **Permission (`@shopnetic/auth`, RP-T7):** Added `Permission.REPORT_FINANCE_READ` (`'report:finance:read'`) to `ADMIN_PERMS` and `SUPER_ADMIN_PERMS` only (not `SERVICE_ADMIN`, `SELLER`, `BUYER`, or `DELIVERY_STAFF`); seeded by `packages/db/prisma/seed.ts`; documented in `plan/03-users-and-rbac.md`.
- **Contracts (`packages/contracts/src/reports.ts`, `reconciliation.ts`, RP-T5):** Added `reportRangeQuerySchema` (`from`/`to` YYYY-MM-DD, valid calendar date, `to >= from`, max 366 days, `granularity` `day|week|month|quarter|year` default `day`), `reportTileSchema` (minor-unit strings / integer counts / integer basis points, nullable `previous`/`lastYear`), response schemas for all 9 seller & admin reports, `REPORT_CSV_COLUMNS` constants, and `'report_ledger_mismatch'` in `reconciliationIssueKindEnumSchema`.
- **Migrations & Prisma schema (`packages/db`, RP-T2):**
  - Migration A (`20261226100000_reports_rp0_tables`): `CREATE SCHEMA IF NOT EXISTS "report"`, 6 tables (`daily_seller`, `daily_product`, `daily_platform`, `daily_seller_money`, `daily_ops`, `rollup_day`), and 5 source indexes (`payment.capture(succeeded_at)`, `payment.refund(succeeded_at)`, `payment.cash_collection(created_at)`, `orders.sub_order(cancelled_at)`, `orders.order(placed_at)` — none of the 5 existed previously; `orders.order` only had `(account_id, placed_at DESC)`).
  - Migration B (`20261226100100_reports_rp0_issue_kind`): `ALTER TYPE "payment"."ReconciliationIssueKind" ADD VALUE IF NOT EXISTS 'report_ledger_mismatch'`; wired into `packages/payments/src/reconciliation/issue-writer.ts` and Admin Reconciliation UI (`apps/admin/messages/en/reconciliation.json`, `reconciliation-view.tsx`).
- **Checkout `sub_order.items_subtotal_minor` check (RP0 item 6):** In `apps/api/src/checkout/checkout.service.ts` lines 1503–1512 & 2095, `sub_order.items_subtotal_minor` is `sum(livePrice * qty)`, which is **after sale prices and volume prices, BEFORE BOGO deals, spend tiers, coupons, and loyalty points** (BOGO deal discounts are evaluated afterwards inside `evaluateForSession(..., liveDeals)` and stored inside `seller_discount_minor` / `platform_discount_minor`, NOT subtracted from `items_subtotal_minor`). Flagged for owner/Claude confirmation on section 2's `"after deals and volume prices"` wording before RP1 builds the rollup (section 2 left unchanged).

### RP1 as built (2026-12-09, built by Gemini)

- **Rollup & ledger check (`packages/payments/src/reports/`):** Implemented `utc-day.ts` (`parseUtcDay`, `formatUtcDay`, `addUtcDays`, `enumerateUtcDays`, `utcDayAgeDays`), `rollup.ts` (`computeDayRollup`, `rollupDay`, `firstReportActivityDay`), and `ledger-check.ts` (`checkAndFinalizeDay`, `REPORT_FINALIZE_MIN_AGE_DAYS = 2`). Computes `report.daily_seller`, `report.daily_product`, `report.daily_platform`, `report.daily_seller_money`, and `report.daily_ops` in a single transaction per UTC day (`rollupDay` clears `final` and `ledgerOk`). Note: in `packages/payments/src/ledger/amounts.ts`, `pointsDiscountMinor` is already a subset of `platformDiscountMinor` (`pointsDiscountMinor <= platformDiscountMinor`), so total platform-funded discounts equal `platformDiscountMinor + platformShippingDiscountMinor`.
- **Expand-only migrations (`packages/db`):**
  - `20261226100200_reports_rp1_seller_money_cols`: added `commission_reversal_minor` and `chargeback_lost_minor` (`BIGINT NOT NULL DEFAULT 0`) to `report.daily_seller_money` (matching `packages/payments/src/ledger/journals.ts`) and updated `sellerMoneyPointSchema` / `REPORT_CSV_COLUMNS.sellerMoney` in `packages/contracts/src/reports.ts`.
  - `20261226100300_reports_rp1_recon_our_ref_varchar`: widened `payment.reconciliation_issue.our_ref` from `UUID` to `VARCHAR(128)` (`USING "our_ref"::text`) so `report_ledger_mismatch` can store `our_ref = YYYY-MM-DD` per RP-T4; updated `upsertReconciliationIssue` (removed `::uuid`), `tax-record.ts` (`so."id"::text`), and `apps/api/src/payment/reconciliation.service.ts` (`resolveOrderLinks` filters to valid UUIDs).
- **Worker & CLI (`apps/workers`):** Added `report-rollup` (`report-rollup-every-15m`, `concurrency: 1`, `src/reports/report-rollup.ts`) wired into `src/main.ts`, and `pnpm --filter @shopnetic/workers report:rebuild --from=YYYY-MM-DD --to=YYYY-MM-DD [--dry-run]` (`src/scripts/report-rebuild.ts`).

### RP2 as built (2026-12-10, built by Gemini)

- **RP1 verification carry-overs:** Renamed `report-rollup` summary `mismatches` to `mismatchedMeasures` and added `mismatchedDays`; scoped `reports.integration.test.ts` and `report-rollup.integration.test.ts` cleanup to the UTC days created by each test.
- **Seller Reports API (`apps/api/src/reports/`):** Added `ReportsModule`, `SellerReportsController` (`GET seller/v1/reports/sales|products|money` and `.../export` with `@RateLimit` 10/min), and `SellerReportsService` + `report-buckets.ts`. Resolves `sellerId` strictly from the authenticated seller session (`approved` only, ignoring any query `sellerId`), reads only `report.*` tables (plus `catalog.product`/`variant` for product titles/SKUs, falling back to SKU or null/localized `(no title)`), computes `previous` and `lastYear` tile deltas (`null` when comparison dates have no `report.rollup_day` rows; `avgOrder` value is `null` when `paidParcels === 0`), fills zero buckets (`day`, Monday–Sunday `week`, `month`, calendar `quarter`, `year`), paginates Products by `itemSalesMinor DESC` (25/page cursor), reads Money closing balances as of `to + 1 day (UTC)` via `sellerPayoutBalances(tx, sellerId, { before })` (shared with statements), and streams `text/csv` (`shopnetic-<report>-<from>-<to>.csv`) with a formula-injection guard on text cells only.
- **Seller BFF & UI (`apps/seller`):** Added `proxyStreamWithBearer` (`apps/seller/src/features/seller-api/proxy-with-bearer.ts`) and `/api/seller/reports/[report]/export/route.ts` forwarding to `/seller/v1/reports/${report}/export` for streamed CSV downloads; added `Reports` under `sales` in `nav-config.ts`; built Server Component `app/[locale]/reports/page.tsx` and client island `features/reports/seller-reports-view.tsx` (`Sales | Products | Money` tabs, URL-synced presets & custom range with inline validation, `@shopnetic/ui` `AreaChart` & `BarChart`, tiles with deltas & info tooltips, "Days in UTC" & "Provisional" badge, Money closing balances + conditional `commissionReversal`/`chargebackLost` columns, CSV download spinner + double-click guard, skeleton/error/offline/empty states); and added the 4 last-30-days report tiles all linking to `/reports` on the seller dashboard (`dashboard/page.tsx`, `dashboard-view.tsx`).

### RP3 as built (2026-12-10, built by Gemini)

- **RP2/RP2-fix carry-overs:** Added scoped `afterAll` day cleanup to `apps/api/src/reports/seller-reports.integration.test.ts` and `apps/workers/src/reports/report-rollup.integration.test.ts`.
- **Admin Reports API (`apps/api/src/reports/`):** Added `ReportsModule`, `AdminReportsController` (`GET admin/v1/reports/sales|sellers|categories|products|operations|money` and `.../export` with `@RateLimit` 10/min), and `AdminReportsService`. Guarded with `StaffAuthGuard` + `PermissionGuard` (`Permission.REPORT_READ` on the first 5 + exports; `Permission.REPORT_FINANCE_READ` on `/money` + `/money/export`). `getSales` and `getSellers` require explicit `{ canReadFinance }` (no fail-open default); when the actor lacks `Permission.REPORT_FINANCE_READ`, `/sales` and `/sellers` (and their CSV exports) omit `commission`, `platformNet`, `buyerPaidMinor`, `refundedWithoutTaxMinor`, and all finance series/columns (never sent as 0). In `categoryId` mode, `/sales` and its CSV return only item-level measures (`itemSales`, `units`, `refundedItem`, `netItemSales`); in `sellerId` mode, `/sales` omits platform-only `orders`, `avgOrder`, and `platformNet`. Supports `ltree` subtree aggregation (`c.path <@ parent.path`), 404 on unknown `sellerId`/`categoryId`/`parentId`, 25/page cursor pagination on `sellers`, `categories`, and `products`, and live `operations.rightNow` queue counts (`kycPending`, `proposalsPending`, `fraudReportsOpen`, `disputesOpen`, `parcelsLate`).
- **Admin BFF & UI (`apps/admin`):** Added `proxyStreamWithBearer` (`apps/admin/src/features/admin-api/proxy-with-bearer.ts`) and `/api/admin/reports/[report]/export/route.ts`; populated `sessionUserSchema.permissions` in `StaffAuthService` so `nav-config.ts`, `reports/page.tsx`, and `page.tsx` gate by permission (`report:read`, `report:finance:read`), never role names; added `"Reports"` link in `SellerInspectModal` (`/reports?tab=sales&sellerId=...`); built `/reports` (`Sales | Sellers | Categories | Products | Operations | Money`, seller and category click-to-filter chips parsed via `sellerWithShopSchema` and `categorySchema` with `"(not found)"` shown only on 404, URL query param sync via `useUrlParamsSync` for `tab`, `sellerId`, and `categoryId`, category drill-down + breadcrumb, item-only tiles/columns in category mode, CSV double-click ref guard and disabled during not-found filter errors, "Days in UTC", "Provisional" badge, localized 404 filter error with Clear filter and no Retry, inline range validation cleared on valid apply/preset, skeleton/error/offline/empty states); replaced the stub admin dashboard with last-30-days tiles and `rightNow` queue links (`fraudReportsOpen` links to `/disputes?tab=reports`, parsed with Zod in `DisputesAdminView`).

## 5. Worked example

Parcel A (Apex, card): placed Dec 1, picked up and captured Dec 2: items $40.00, shipping $5.00, seller coupon −$4.00, tax $3.28, total $44.28, commission $4.00, card fee $1.58. Parcel B (Apex, COD): placed Dec 2, cash collected Dec 3: items $20.00, shipping $5.00, tax $1.80, total $26.80. Parcel A comes back undelivered Dec 4: full refund $44.28 (items and shipping after the coupon $41.00, tax $3.28; split by the credit note code).

| Day | Paid parcels | Gross sales | Seller discounts | Tax | Refunds | Placed |
| --- | --- | --- | --- | --- | --- | --- |
| Dec 1 | 0 | 0 | 0 | 0 | 0 | 1 |
| Dec 2 | 1 | 45.00 | 4.00 | 3.28 | 0 | 1 |
| Dec 3 | 1 | 25.00 | 0 | 1.80 | 0 | 0 |
| Dec 4 | 0 | 0 | 0 | 0 | 44.28 (41.00 without tax) | 0 |

Range Dec 1–4: gross sales $70.00, net sales $70.00 − $4.00 − $41.00 = $25.00, tax collected $5.08, tax refunded $3.28. Dec 2 stays the same forever (RP-D2).

## 6. UI Tests Specification

Use review with seed sellers (seller@ = Apex, fx-seller-113@), admin@ (has `report:read` and `report:finance:read`), service@ (none). Rollups come from the `report-rollup` job; for a quick check run `report:rebuild` on review (ask Claude).

### Group A — Rollup and ledger (RP1)

- A1 After deploy, within a few runs every day since the first sale has a rollup; numbers for a known day match the orders paid that day (count, gross, tax, commission).
- A2 Capture a new card parcel → within 15 minutes today's tiles include it; a refund today lands on today, not on the order day.
- A3 A day 2+ days old with matching ledger → final, no "Provisional" badge. Force a mismatch in a scratch test → issue "Report does not match the ledger" on the Reconciliation page; fixed → day final, issue resolved.
- A4 `report:rebuild --dry-run` prints totals and changes nothing; a real rebuild gives the same numbers.

### Group B — Seller reports (RP2)

- B1 Dashboard: 4 tiles for the last 30 days with deltas; click opens Reports.
- B2 Sales tab: presets and custom range; day / week / month / quarter / year; tiles with previous and last-year deltas ("—" when nothing to compare); chart; table; "Days in UTC".
- B3 Products tab: own products only, sorted by sales, Load more; refunded units shown.
- B4 Money tab: commission, refunds, payouts, reserve; closing balances equal `/balance` and the month's statement totals.
- B5 CSV: file name with the range, header row, no buyer data, numbers equal the table.
- B6 Another seller's data cannot be reached (no id in the URL; API ignores any `sellerId`).

### Group C — Admin reports (RP3)

- C1 Dashboard tiles and operations counts; finance tiles only with `report:finance:read`.
- C2 Sales tab: platform, then filtered by one seller (chip, clear) and by a category subtree; totals of the Sellers tab equal the platform Sales tiles.
- C3 Categories: top level first, drill into children; Products: per product with seller.
- C4 Operations: daily series (KYC reviewed, sellers approved, disputes, reports, late parcels) and "right now" counts equal the queues' own pages.
- C5 Money: commission, platform discounts, card fees, chargebacks, tax collected / refunded, payouts, platform net; equals the ledger for a final month.
- C6 Permissions: Service Admin has no Reports menu and the API says 403; an Admin without `report:finance:read` (temporary role) has no Money tab and 403 on money endpoints.
- C7 CSV on each tab; admin seller window "Reports" link opens the seller-filtered view.

### Group D — Loading, Error & Network Resiliency

- D1 Slow API → skeleton tiles and chart, no layout jump; range change resets to the skeleton (no stale numbers).
- D2 500 → localized message with Try again, page shell stays; malformed body → same message.
- D3 Offline → offline message; CSV download offline → "Could not download"; double click on CSV sends once.
- D4 Bad custom range (to before from, over 366 days) → field message, no request.
- D5 390 px: tiles stack, chart fits, tables scroll inside their box only, no sideways page scroll; dark mode readable.

## 7. Feature index rows

`FEATURE-INDEX` section 30: daily rollups + ledger check, seller reports, admin reports, admin operations reports → Planned, scheduled; XLSX / async export / scheduled digests and traffic / funnel / cohorts stay Planned, unscheduled (later phases, section 9).

## 8. Not in this phase

Traffic and funnel, search analytics, engagement, cart abandonment, promotions ROI, inventory analytics beyond the existing catalog health, cohorts, saved views, scheduled digests, XLSX, async exports, seller timezone, multi-currency, warehouse (ClickHouse / BigQuery).

## 9. Earlier draft (kept for later phases)

Written 2026-08-31 before this phase was planned. Where it differs from sections 0–8, sections 0–8 win for this phase.


**Business reporting** for Admins (platform-wide) and Sellers (their shop):
sales, traffic, clicks, conversion, inventory, finance — by day/week/month/
quarter/year and by many dimensions. This is *not* `18-observability` (that is
system health / SLOs). Both draw from the **same event pipeline** (`27` section 3).

### 1. Consumers & scope

| Consumer | Scope | Access |
|----------|-------|--------|
| Seller | Own shop only: their products, variants, orders, payouts, traffic to their listings | `report:seller:read` (scope `seller:{id}`) |
| Admin | Platform-wide, drill into any seller/category/brand | `report:admin:read` |
| Super Admin | + financial/close reports, cohort exports | `report:finance:read` |
| Finance/Ops (custom role) | Ledger-reconciled money reports, payout runs | permission bundle (`03`) |

Sellers **never** see other sellers' data or buyer PII; all seller-facing figures
are their slice only.

### 2. Report catalog

#### Sales & revenue
- Units sold, gross sales (GMV), net sales (after refunds/cancellations), AOV,
  order count, items per order.
- By: product, variant, category (any level), brand, seller, coupon/campaign,
  traffic source, region, new-vs-returning buyer, device.
- Time series at day / week / month / quarter / year + custom range;
  period-over-period delta and YoY.

#### Traffic & funnel
- Impressions → product clicks (CTR) → PDP views → add-to-cart → checkout start →
  orders (conversion at each step), by product / category / source / campaign.
- Search: query volume, top queries, zero-result queries, search→click→purchase.
- Landing/rail performance (which home rail drives clicks/GMV — feeds `27`).

#### Engagement / behavior
- Product views, unique viewers, dwell time, media opens, wishlist adds,
  "also viewed" click-through, repeat-view rate.
- Cart: add rate, abandonment rate, abandonment reasons (from `29` alerts:
  price increase, OOS), recovery rate.

#### Quality
- Rating average & distribution, review volume & recency.
- Return rate, cancellation rate (buyer vs seller initiated), dispute rate,
  "not as described" rate, on-time-ship %, response time.
- Seller health score trend (`05` section 7).

#### Inventory
- Stock on hand (units + retail value), by product/variant/warehouse.
- Sell-through rate, days-of-cover, aging buckets, low-stock & out-of-stock
  lists, restock recommendations, dead stock.

#### Finance (money figures reconcile to the ledger, `13`)
- Commission earned (platform) / paid (seller), payment processing fees, other
  fees, refunds issued, chargeback losses, net payout, reserve balance.
- Payout runs: scheduled vs paid, failures, per-seller statements.
- Platform P&L view (Admin/Finance): revenue vs costs by period.
- Tax summaries (per jurisdiction, once relevant — `22` Q11/Q24).

#### Promotions
- Redemptions, discount cost, orders driven, incremental lift vs baseline,
  budget spent vs allocated, ROI, per campaign / per coupon.

#### Operational (Admin)
- Seller onboarding funnel & time-to-approve, active sellers, catalog size,
  moderation queue throughput & age, dispute resolution time, ticket CSAT.

### 3. Data pipeline

```
raw events (client interactions, sampled)  ─┐
domain events (order.placed, refund.completed, review.published,               ├─► raw_event store (append-only, partitioned by day)
              return.completed, offer.stock_changed, payout.paid, ...)  ───────┘        │
                                                                                       ▼
                                                         rollup workers (BullMQ, scheduled)
                                                          hourly  -> provisional "today" tiles
                                                          daily   -> report_daily_* summary tables (after day close)
                                                          on close/reconcile -> finalize money figures vs ledger
                                                                                       │
                                          ┌────────────────────────────────────────────┤
                                          ▼                                            ▼
                              summary tables (Postgres,                    near-real-time counters (Redis)
                              read-replica-served)                          "today so far", live tiles
                                          │
                                          ▼
                              Reporting API (BFF)  ->  Admin & Seller dashboards, CSV/XLSX exports
```

- **Never query OLTP order/ledger tables directly for dashboards.** Reports read
  **pre-aggregated summary tables** (`report_daily_product`, `report_daily_seller`,
  `report_daily_category`, `report_daily_campaign`, `report_daily_finance`, …),
  served from a **read replica**. Ad-hoc / high-cardinality analysis goes to a
  columnar warehouse later (ClickHouse/BigQuery — deferred, `01`/`21` P4).
- Summary tables are partitioned by date, keyed by (date, dimension ids), with
  additive measures so ranges are simple `SUM`s.
- Rollups are **idempotent and reprocessable** — a day can be recomputed from
  `raw_event` + domain history if logic changes or late data arrives.

### 4. Freshness & correctness

- **Provisional vs final**: "today" and the current period are labeled
  *provisional* (from hourly rollups + Redis counters). A period is marked
  *final* after day-close + payment reconciliation (`13` section 8).
- **Restatement**: a refund/cancellation/chargeback is attributed to the period
  of the **original order** (net sales for last month can change when a return
  lands this month). Reports show "net (as of {date})" and a changelog of
  restatements for closed periods.
- **Money must tie to the ledger.** A CI/periodic check asserts
  `Σ report_daily_finance == ledger` for each closed period; drift raises an
  alert and blocks finalization (`18` section 9).
- Timezone: rollup day boundary is a configured business timezone; seller reports
  can display in the seller's timezone with a clear label.

### 5. Delivery / UX

- Dashboards: overview tiles (period + delta), time-series charts, breakdown
  tables with drill-down, comparison mode (period vs period), saved views.
- **Exports**: any table → async job → CSV/XLSX in object storage → download link
  + email (never a blocking request, `06` cross-cutting).
- **Scheduled reports**: seller/admin can schedule a weekly/monthly email digest
  or export.
- Charts follow the `dataviz` skill conventions when built; consistent with the
  design system (`CODING-RULES.md` section G, admin = denser).
- All labels/units via i18n + `Intl` (`24`).

### 6. Event schema governance

- Every trackable interaction is a **registered event type** with a Zod schema in
  `@shopnetic/contracts` (name, required props, PII policy). Adding a feature that
  should be measurable = register its events (checklist item, like notifications
  in `15`).
- Client events are sampled/batched; server/domain events are authoritative for
  anything money- or outcome-related.
- Bot/self/internal traffic filtered before rollups (`27` section 3).

### 7. Privacy

- Seller/admin reports are **aggregates**; no buyer PII in report outputs.
- Cohort/segment reports use non-identifying buckets (new vs returning, region,
  device class), gated by consent for anything user-level.
- Raw event retention per `20` section 5; summary tables kept long-term (small).
- Per-user analytics (for personalization, `27`) are a separate consented store,
  not exposed in business reports.

### 8. Phasing

| Phase | Reporting |
|-------|-----------|
| MVP (P2) | Event capture + domain events flowing to `raw_event`. Core daily rollups: sales, units, GMV, refunds, payouts by product/seller/day. Seller dashboard: sales, orders, top products, low stock. Admin: GMV, orders, refunds, top sellers/categories, moderation/onboarding counts. CSV export. Money ties to ledger. |
| P3 | Full funnel & traffic reports, campaign/coupon ROI, inventory analytics, cohorts, scheduled digests, comparison mode, more dimensions. |
| P4 | Columnar warehouse for ad-hoc/self-serve analytics, forecasting, anomaly detection, seller benchmarking ("you vs category median"). |

## Changelog

- 2026-12-11 — Manual tests for reports added to `Manual_UI_tests.txt` section 18 (T363–T385); rows Claude passed on review are marked, the rest are for the owner.
- 2026-12-10 — Reports Shipped: RP3-fix2 passed on review (category chip name by URL, URL sync of tab/seller/category, required `canReadFinance`, `buyerPaid` / `refundedWithoutTax` hidden without `report:finance:read`, CSV disabled on not-found filters). Finance gating checked live with a temporary `report:read`-only role (removed afterwards).
- 2026-12-10 — RP3-fix2: parsed category and seller chip resolution with `categorySchema` / `sellerWithShopSchema` (showing `"(not found)"` only on 404), required `opts: { canReadFinance }` on `AdminReportsService.getSales`/`getSellers`, omitted `buyerPaidMinor` and `refundedWithoutTaxMinor` from `/sales` series and CSV exports without `report:finance:read`, synced `tab`/`sellerId`/`categoryId` to the URL via `useUrlParamsSync`, and disabled `"Download CSV"` during filter-not-found error states.
- 2026-12-10 — RP3-fix: gated platform finance fields/columns on `report:finance:read` in API & CSV, added `permissions` to `sessionUserSchema` for permission-based Admin UI gating, switched category-mode Sales to item-only tiles/columns and seller-mode to omit platform-only tiles, added scoped `afterAll` source-row cleanup to `admin-reports.integration.test.ts`, linked fraud reports to `/disputes?tab=reports`, added CSV double-click ref guard, and rendered localized 404 filter state without Retry.

- 2026-12-10 — RP3 built (`apps/api/src/reports` admin endpoints + streamed CSV export, `apps/admin` dashboard + `/reports` page + seller inspect link + stream BFF proxy, RP2/RP2-fix test cleanup carry-overs). Review pending.
- 2026-12-10 — RP2-fix: fixed `/seller/v1` prefix on seller CSV export BFF proxy, shared `sellerPayoutBalances(tx, sellerId, { before })` for as-of `to` closing balances and statements, nullable `avgOrder` tile when `paidParcels === 0`, product title fallback (SKU / localized `(no title)`), CSV formula-injection guard on text cells, all 4 dashboard tiles linked, and `reportDataEnvelopeSchema` parsing.
- 2026-12-10 — RP2 built (`apps/api/src/reports` seller endpoints + streamed CSV export, `apps/seller` `/reports` page + dashboard tiles + stream BFF proxy, RP1 verification carry-overs). Review pending.
- 2026-12-09 — RP1 built (`computeDayRollup`, `rollupDay`, `checkAndFinalizeDay` in `@shopnetic/payments`, `report-rollup` 15-min worker + backfill + ledger check + `report:rebuild` CLI in `apps/workers`, expand-only migrations for `daily_seller_money` and `reconciliation_issue.our_ref`). Review pending.
- 2026-12-09 — RP0 verified on review (pass). Item sales definition corrected to what checkout stores (before deals, spend tiers, coupons, points). Charts are Recharts wrappers in `@shopnetic/ui` (Tremor 3.18 needs React 18).
- 2026-12-09 — RP0 built (Recharts-based Tremor chart wrappers in `@shopnetic/ui`, `report:finance:read`, `packages/contracts/src/reports.ts`, `report` schema + 6 rollup tables + 5 source indexes, `report_ledger_mismatch` enum + Reconciliation UI label, checkout `items_subtotal_minor` finding noted). Review pending.
- 2026-12-09 — Phase planned with the owner: decisions RP-D1–RP-D10, technical design RP-T1–RP-T10, batches RP0–RP3 (agy builds, Claude verifies). The 2026-08-31 draft moved to section 9.
- 2026-08-31 — Initial draft.
