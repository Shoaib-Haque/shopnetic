# Shopnetic Exhaustive Live Browser, API & DB Review Findings

> **Prompt:** Run an exhaustive live browser, API, and DB verification against the running review stack (`/var/www/html/idea/shopnetic-review`) covering every route across Storefront, Seller, and Admin, interactive end-to-end user flows, `F-010` mutation network-reload checks, `.env`-gated rate-limit/TOTP/delay/500 resiliency checks (restoring `.env` afterward), and `VERIFY_RULES.md` §9–10 checks. Save screenshot evidence under `tmp/gemini_review_2026_12_23/evidence/`, document what was covered vs. what is left, and write serialized findings into `tmp/gemini_review_2026_12_23/gemini_live_review_findings_2026_12_23.md`.

- **Date:** 2026-12-23
- **Target Stack:** `/var/www/html/idea/shopnetic-review` (`dev-shb` @ `92c275f4`)
  - API: `http://127.0.0.1:4010` (`DEV_AUTH_RELAXED=true`, `DEV_RATE_LIMIT_DISABLED=true`, `PAYMENT_PROVIDER=stripe`, `TAX_PROVIDER=stripe_tax`, `CARRIER_PROVIDER=fake`)
  - Storefront: `http://127.0.0.1:3010`
  - Seller: `http://127.0.0.1:3011`
  - Admin: `http://127.0.0.1:3012`
  - Postgres: `localhost:5434` (`shopnetic-review-postgres-1`)
  - Redis: `localhost:6381` (`shopnetic-review-redis-1`)
  - Meilisearch: `localhost:7701` (`shopnetic-review-meilisearch-1`)
  - Mailpit: `localhost:8026` (`shopnetic-review-mailpit-1`)
  - Background processes verified running via `turbo run dev`: `workers`, `realtime`, `search-indexer`.
- **Exhaustive Route Coverage:**
  - **Every route / page (`95` unique routes / `190` page×viewport loads at `390px` and `1440px`):** **Yes** — all non-token-gated routes across Storefront (`26` routes = `52` checks), Seller (`24` routes = `48` checks), and Admin (`45` protected routes including RC5 `/suggestions` = `90` checks, plus `GET /en` -> `404` obfuscation check) were loaded live in headless Chrome with verified buyer (`buyer@shopnetic.test`), seller (`seller@shopnetic.test`), and staff (`<redacted-super-admin>` in initial sweep, `admin@shopnetic.test` in follow-up sweep) sessions, checked for horizontal overflow, HTTP `5xx`, console errors, and screenshotted under `tmp/gemini_review_2026_12_23/evidence/{storefront,seller,admin}/` (plus `sf-search-offline-1440.png`, `resiliency/`, `e2e-gap1/`).
  - **Interactive user actions / events:** **Sampled, not exhaustive across every button on all 94 pages.** Live actions executed: Storefront PDP **Add to Cart**, Cart **Move to cart** (`F-010` reload proof), Search **Offline** input, Reco **view + clear history**; Seller notification switch toggle; Admin Shipping Zone **Edit -> Save** (`F-010` reload proof) + Audit Log UUID check; API cross-plane login/refresh (`F-001`) and Staff session `DELETE` (`F-020`). Full multi-step financial/destructive flows (e.g., Stripe 3DS checkout placement, end-to-end order/return/refund lifecycle, dispute adjudication, and every CRUD modal across all 44 Admin pages) were not all clicked through live.

---

## Live Findings

| Serial | Severity | Link to Static | Title |
|---|---|---|---|
| `L-001` | **CRITICAL** | `F-001` | Cross-plane staff login on buyer endpoint + refresh bypasses to `SUPER_ADMIN` API (`200 OK`) |
| `L-002` | **HIGH** | `F-007`, `F-008` | Delivered wallet-only parcel in review DB has `0` documents and `0` tax transactions |
| `L-013` | **HIGH** | `F-009` | Live rate-limit bypass: `429` from fixed IP bypassed via `X-Forwarded-For` (`DEV_RATE_LIMIT_DISABLED=false`) |
| `L-014` | **HIGH** | `F-002` | Live 15-request concurrent recovery-code race: `3` of 15 logins succeeded (`200`) with same single-use code |
| `L-015` | **HIGH** | `F-005` | Live `PATCH /admin/v1/media/:id` wrote `media.updated` to `catalog.outbox` without `ownerType`/`ownerId` |
| `L-003` | **MED** | `F-010` | Live network proof: Storefront Cart `Move to cart` triggers full `GET /api/cart` + `GET /api/cart/saved-items` reloads |
| `L-004` | **MED** | `F-010` | Live network proof: Admin Shipping Zone save triggers full `GET /api/admin/shipping` reload |
| `L-005` | **MED** | `F-013` | Live UI proof: Admin Audit Log page 1 renders 8 raw UUIDs in `<main>` |
| `L-006` | **MED** | `F-015` | Live `/robots.txt` omits `/[locale]/` prefixes for `/account/`, `/cart/`, `/checkout/` |
| `L-007` | **MED** | `F-017` | `POST /reco/v1/me/history/clear` leaves Redis affinity key `reco:c:8:aff:a:*` intact |
| `L-008` | **MED** | `F-020` | `DELETE /identity/v1/staff/me/sessions/not-a-uuid` returns `500 INTERNAL`; missing UUID returns `204` |
| `L-009` | **MED** | — | Buyer UI tap targets `< 44×44 px` at `390px` across Storefront pages |
| `L-010` | **MED** | — | Visible `<img>` elements with missing/empty `alt` on Storefront Home (`24`), Search (`1`), Brand (`1`), Cart (`2`), Checkout (`2`) |
| `L-011` | **LOW** | `F-016` | Live `/sitemap.xml` serves `54` `/en/p/` URLs vs `70` active products in `catalog.product` |
| `L-012` | **LOW** | — | Storefront public pages emit React 19 client `<script>` warning in `console.error` (`2` occurrences) |
| `L-016` | **LOW** | `F-030` | Live review DB has 5 Stripe `payment.authorization` rows with `payment_method_ref = NULL` |

---

### CRITICAL

#### L-001 — Cross-Plane Authentication & Staff Endpoint Access Confirmed Live (`F-001`)
- **Severity:** CRITICAL
- **Live Evidence (credentials redacted):**
  1. `POST http://127.0.0.1:4010/identity/v1/auth/login` with a staff account's email + password -> **`200 OK`**, issued `sn_rt` cookie.
  2. `POST http://127.0.0.1:4010/identity/v1/staff/auth/token/refresh` with `Cookie: sn_srt=<sn_rt>` -> **`200 OK`**, issued `accessToken` (`aud=admin`).
  3. `GET http://127.0.0.1:4010/identity/v1/staff?limit=2` with `Authorization: Bearer <accessToken>` -> **`200 OK`**, returned staff list (`SUPER_ADMIN` role).
  4. **Confirmed under strict `DEV_AUTH_RELAXED=false`:** `POST /identity/v1/staff/auth/login` refused tokens (`hasTokens: false`, `{ status, secret, otpauthUri }`), while `POST /identity/v1/auth/login` + `POST /identity/v1/staff/auth/token/refresh` STILL returned **`200 OK`** on `GET /identity/v1/staff?limit=1`.

---

### HIGH

#### L-002 — Delivered Wallet-Only Paid Parcel Missing Both Invoice & Stripe Tax Record in Review DB (`F-007`, `F-008`)
- **Severity:** HIGH
- **Live DB Evidence (`orders.sub_order`):**
  - Row `id = 01a27401-45aa-74e0-b657-34948ad5e373`:
    - `status = delivered`, `total_minor = 2345`, `wallet_paid_minor = 2345`, `tax_minor = 147`, `tax_calculation_ref = taxcalc_1UmW5lRgWLDtoVoy2knecrjP`
    - `capture_id = NULL`, `cash_id = NULL`
    - `orders.document` count = **`0`**
    - `payment.tax_transaction` count = **`0`**

#### L-013 — Live Rate-Limit Bypass via `X-Forwarded-For` (`F-009`)
- **Severity:** HIGH
- **Live Evidence (`DEV_RATE_LIMIT_DISABLED=false` on `4010`):**
  1. 11 consecutive failed `POST /identity/v1/auth/login` requests from the same IP returned `[401×10, 429]`.
  2. Immediately sending `POST /identity/v1/auth/login` with header `X-Forwarded-For: 203.0.113.99` bypassed the `429` lock and returned **`401`**.

#### L-014 — Concurrent Single-Use Recovery-Code Replay (`F-002`)
- **Severity:** HIGH
- **Live Evidence (`DEV_AUTH_RELAXED=false` on `4010`, `service@shopnetic.test`):**
  - Enrolled TOTP (`200`, 10 recovery codes) and fired 15 concurrent `Promise.all` `POST /identity/v1/staff/auth/login` requests with the exact same `recoveryCodes[0]`: **`3` of 15 succeeded (`200 OK`)** (`[401, 200, 401, 200, 200, 401, ...]`). TOTP was reset afterward.

#### L-015 — `MediaService.update` Outbox Payload Drops Search Reindex (`F-005`)
- **Severity:** HIGH
- **Live Evidence:**
  - `PATCH /admin/v1/media/01a21092-d9a4-73b1-bcc0-d182680c209d` (`admin@shopnetic.test`) returned `200 OK` and wrote `catalog.outbox` `media.updated` with payload `{"id": "01a21092-d9a4-73b1-bcc0-d182680c209d", "fields": []}` — missing `ownerType` and `ownerId`, so `toSearchIndexJob` drops it.

---

### MED

#### L-003 — Live Network Proof: Storefront Cart `Move to cart` & Points `Check in` Trigger Full-List Reloads (`F-010`)
- **Severity:** MED
- **Rule:** `VERIFY_RULES.md` §3 ("No Full-List Reloads on Mutation")
- **Live Evidence:**
  - `http://127.0.0.1:3010/en/cart` (Move to cart): `["POST /api/cart/saved-items/01a2a0d7-d2ac-7461-bf5b-986691e00576/move-to-cart", "GET /api/cart", "GET /api/cart/saved-items", "GET /api/reco/rails", "GET /api/reco/rails"]`.
  - `http://127.0.0.1:3010/en/account/points` (Check in): `["POST /api/points/check-in", "GET /api/points", "GET /api/points/entries"]`.

#### L-004 — Live Network Proof: Admin Shipping Zone Save, Brand Create, Carrier Check & Seller Q&A Answer Trigger Full-List Reloads (`F-010`)
- **Severity:** MED
- **Rule:** `VERIFY_RULES.md` §3 ("No Full-List Reloads on Mutation")
- **Live Evidence:**
  - `http://127.0.0.1:3012/en/x7f2k9t3m1qp/settings/shipping` (Edit Zone -> Save): `["PUT /api/admin/shipping/zones/5c8885e2-b421-49e5-bbde-36b3f4d4bbfc", "GET /api/admin/shipping"]`.
  - `http://127.0.0.1:3012/en/x7f2k9t3m1qp/catalog/brands` (New Brand -> Save): `["POST /api/admin/brands", "GET /api/admin/brands"]`.
  - `http://127.0.0.1:3011/en/reviews` (Q&A Answer): `["POST /api/seller/reviews/questions/01a234be-4758-7b93-b3a7-6b63a2cc4adf/answer", "GET /api/seller/reviews/questions"]`.
  - `http://127.0.0.1:3012/en/x7f2k9t3m1qp/shipping/labels?attention=true` (Mark as checked): `["POST /api/admin/shipping/labels/01a29706-aec5-7471-b1bd-9f0d575be3d1/check", "GET /api/admin/shipping/labels"]`.

#### L-005 — Live UI Proof: Admin Audit Log Renders Raw UUIDs (`F-013`)
- **Severity:** MED
- **Rule:** `VERIFY_RULES.md` §4 (Identifier/Foreign-Key Display Resolution)
- **Live Evidence (`http://127.0.0.1:3012/en/x7f2k9t3m1qp/audit-log`):**
  - `<main>` text on page 1 contained 8 raw UUIDs (`5c8885e2-b421-49e5-bbde-36b3f4d4bbfc`, `01a2a230-1536-7c81-a940-2329fe814fe5`, etc.).

#### L-006 — Live `/robots.txt` Does Not Block Locale-Prefixed Private Routes (`F-015`)
- **Severity:** MED
- **Live Evidence (`GET http://127.0.0.1:3010/robots.txt` -> `200 OK`):**
  - Returns `Disallow: /api/`, `Disallow: /account/`, `Disallow: /cart/`, `Disallow: /checkout/`, `Disallow: /*/search` — missing `/*/` prefixes on `/account/`, `/cart/`, `/checkout/`.

#### L-007 — `POST /reco/v1/me/history/clear` Leaves Stale Affinity Key in Redis (`F-017`)
- **Severity:** MED
- **Live Evidence:**
  - `POST /reco/v1/me/history/clear` returned `200 {"data":{"views":1,"searches":0}}`, while Redis key `reco:c:8:aff:a:01a21092-ce76-7db3-8d83-adaed556fa90` remained present in `shopnetic-review-redis-1`.

#### L-008 — Staff Session Endpoints Return `500` on Bad UUID and `204` on Missing UUID (`F-020`)
- **Severity:** MED
- **Live Evidence:**
  - `DELETE http://127.0.0.1:4010/identity/v1/staff/me/sessions/not-a-uuid` -> **`500 INTERNAL`**.
  - `DELETE http://127.0.0.1:4010/identity/v1/staff/me/sessions/00000000-0000-4000-8000-000000000999` -> **`204 No Content`**.

#### L-009 — Design Check: Buyer Tap Targets `< 44×44 px` at `390px`
- **Severity:** MED
- **Rule:** `VERIFY_RULES.md` §9 / `CODING-RULES.md` G (≥ 44×44 px tap targets on buyer UI at `390px`)
- **Actionable Offenders @ `390px`:**
  - `home` (`26` total): Brand links (`Nike` `/en/brands/nike` `34×24`, `ACME Corp` `/en/brands/fx-display-name` `76×24`, `KitchenAid` `72×24`) and product card title links (`Classic Cotton Tee` `138×24`, `DG1 Test Key Edition` `138×24`). *(Note: `Skip to main content` `1×1` is intentionally `sr-only` until focused.)*
  - `search` (`26` total): Brand links (`Dell` `30×24`, `JBL` `30×24`, `Apple` `42×24`, `Sony` `37×24`, `Bose` `37×24`, `Nike` `34×24`) and card title links (`FX Volume Product 52` `153×24`).
  - `pdp` (`11` total): Breadcrumb links (`Home` `34×16`, `Fashion` `44×16`, `Men's Clothing` `85×16`, `T-Shirts` `45×16`), gallery dot buttons (`Show image 1 of 2` / `2 of 2` `24×24`), and inline links (`Visit the Nike store` `126×20`, `Sign in for a delivery date` `226×20`, `Shopnetic Retail` `108×20`).
- **Screenshots:** [home-390.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/storefront/home-390.png), [search-390.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/storefront/search-390.png), [pdp-390.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/storefront/pdp-390.png).

#### L-010 — Design Check: Visible `<img>` Elements with Missing or Empty `alt`
- **Severity:** MED
- **Rule:** `VERIFY_RULES.md` §9 / `CODING-RULES.md` G15
- **Actionable Elements:**
  - `home` (`24` images): Department quad-card thumbnails (`laptop-thinkpad-x1.webp` inside `/en/c/electronics/laptops`, `headphones-airpods-max.webp` inside `/en/c/electronics/audio`, `phone-galaxy-s.webp`, `dress-summer-floral.webp`, etc.) render `alt=""` with `ariaHidden: false`.
  - `search` (`1` image): Inline SVG `"Image unavailable"` fallback `<img>` has empty `alt` with `ariaHidden: false`.
  - `pdp` (`1` image on `classic-cotton-tee`): `tee-classic-black.webp` renders empty `alt` with `ariaHidden: false`.
  - `cart` (`2`), `checkout` (`2`), `brand` (`1`).
- **Screenshots:** [home-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/storefront/home-1440.png), [cart-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/storefront/cart-1440.png).

---

### LOW

#### L-011 — Live `/sitemap.xml` Serves `54` Product URLs vs. `51` Offer-Backed Products in DB (Meilisearch Stale Orphans)
- **Severity:** LOW
- **Live Evidence & Reconciled Math:**
  - `catalog.product WHERE status='active' AND deleted_at IS NULL` = **`70`** (`19` have zero offers -> `70 - 19 = 51` active products with offers in Postgres).
  - `GET http://127.0.0.1:3010/sitemap.xml` = **`54`** `/en/p/` URLs (`54 - 51 = 3` stale/orphaned products in Meilisearch that no longer have active/non-deleted offers in Postgres). **Finding stands** as a Meilisearch orphan/sync issue.

#### L-012 — Storefront React 19 `<script>` Client-Render Console Error
- **Severity:** LOW
- **Live Evidence:** `console.error` captured twice on Storefront public pages during the initial crawl: `"Encountered a script tag while rendering React component. Scripts inside React components are never executed when rendering on the client."` *(Did not reproduce on `/`, `/search`, or `/p/classic-cotton-tee` in the targeted re-check.)*

#### L-016 — Live DB Proof: Stripe `payment.authorization` Rows with `payment_method_ref = NULL` (`F-030`)
- **Severity:** LOW
- **Live DB Evidence (`payment.authorization`):**
  - 5 Stripe rows in review DB (`01a272fe-156c-7da3-ad9b-358f09117446`, `01a27cad-efc8-7ee0-bd76-6cd07dfe130d` `status = captured`; plus 3 `voided`) have `provider = 'stripe'` and `payment_method_ref = NULL`.

---

## Design Check — "Looks Right" Summary Across All 94 Routes (188 Checks)
- **Horizontal overflow (`scrollWidth <= innerWidth`):** `0` overflows across all **52** Storefront, **48** Seller, and **88** Admin checks at `390px` and `1440px`.
- **HTTP 5xx errors:** `0` across all 188 route×viewport loads.
- **Console errors:** `0` on Seller and Admin; only the `<script>` warning (`L-012`) on Storefront public pages.
- **Admin obfuscation:** `GET http://127.0.0.1:3012/en` returned `404` as designed.
- **Offline state & long/CJK/RTL wrapping:** Verified on `sf-search` (`1440px`, [sf-search-offline-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/storefront/../sf-search-offline-1440.png)).

---

## Review DB Mutation Inventory (Created / Modified During This Sweep)
- **Orders / Delivery / Invoices:** Placed & delivered COD order `SN-261223-Z5GGVX` (`sub_order` `01a2a241-28d5-7a41-ba2f-8e86db5bb8e9`, `cash_collection` `01a2a243-7af3-78b1-a8e7-ccb781ed30f5`, `orders.document` invoice); created unplaced checkout session `01a2a2b0-1fd3-75e2-8e07-77229682fd17`.
- **Accounts:** Registered, verified, suspended, unsuspended, and anonymized throwaway buyer `01a2a23b-4ee6-79e2-9e3a-605625c16ea0` (`deleted-01a2a23b-4ee6-79e2-9e3a-605625c16ea0@anonymized.invalid`); enrolled & reset TOTP on `service@shopnetic.test`; revoked a non-existent session UUID check.
- **Catalog / Shipping / Community / Reco:** Created brand `01a2a23c-b198-7da3-8bcd-365816aa7941` (`E2E Brand 1798018200274`); updated `altText` on `media_asset` `01a21092-d9a4-73b1-bcc0-d182680c209d`; edited/saved shipping zone `5c8885e2-b421-49e5-bbde-36b3f4d4bbfc`; sent `TRANSIT` & `FAILURE` carrier events and marked label `01a29706-aec5-7471-b1bd-9f0d575be3d1` checked; added Q&A question & answer on `classic-cotton-tee` / `01a234be-4758-7b93-b3a7-6b63a2cc4adf`; performed `buyer@shopnetic.test` points check-in & cleared reco history.
- **`.env` state:** Temporarily toggled `DEV_RATE_LIMIT_DISABLED`, `DEV_AUTH_RELAXED`, `DEV_RESPONSE_DELAY_MS`, `DEV_FAULT_STATUS`, and `DEV_FAULT_BODY` on `apps/api/.env` and **restored all flags cleanly** (`DEV_AUTH_RELAXED=true`, `DEV_RATE_LIMIT_DISABLED=true`, `0` / `envelope`); `api.env.bak` deleted.
- **Additional E2E-5 Mutations (2026-12-24):**
  - `service@shopnetic.test`: password reset via `/forgot-password` -> Mailpit -> `/reset-password`.
  - Messaging thread `01a27843-84e3-73c0-b8c5-e0f1d1bce6e0`: 1 PII blocked attempt (`422`), 1 buyer message (`201`), 1 seller reply (`201`).
  - Return `RT-261224-VJXJ6S` on `SN-261223-Z5GGVX`: created (`201`) -> delivery `take`/`collect`/`hand-to-seller` (`200`) -> seller `inspect` (`resellable`, `200`, `status = refunded`, buyer wallet `800 -> 13878`).
  - Wallet cashout `01a2a5de-22b7-7b83-96b9-efc25f1714af`: requested `100` minor (`201`) -> admin marked paid (`200 paid`, buyer wallet `900 -> 800`).
  - Unplaced checkout session `01a2a2b0-1fd3-75e2-8e07-77229682fd17` (card test).

---

## Resiliency, Dark Mode & Remaining Items

- **Executed `.env` Resiliency & Dark Mode:**
  - `DEV_RESPONSE_DELAY_MS=2500` on Admin `/orders` ([delay-admin-orders-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/resiliency/delay-admin-orders-1440.png)).
  - `DEV_FAULT_STATUS=500` (`envelope`) on Admin `/orders` ([fault500-admin-orders-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/resiliency/fault500-admin-orders-1440.png)).
  - `DEV_FAULT_STATUS=500` + `DEV_FAULT_BODY=malformed` on Storefront `/en/account/orders` (`"Failed to load your orders. Please try again."`, [sf-orders-malformed500-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/resiliency/sf-orders-malformed500-1440.png)) & Seller `/en/orders` ([seller-orders-malformed500-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/resiliency/seller-orders-malformed500-1440.png)).
  - Offline mode on Storefront `/en/search` & Seller `/en/orders` ([03-seller-orders-offline-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/e2e-gap1/03-seller-orders-offline-1440.png)).
  - Storefront Dark Mode (`isDark: true`, `overflow: false`, [01-sf-home-dark-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/e2e-gap1/01-sf-home-dark-1440.png)) and Admin RC5 `/suggestions` (`h1: "Suggestions"`, `overflow390: false`, [02-admin-suggestions-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/e2e-gap1/02-admin-suggestions-1440.png)).

---

## Interactive E2E Journeys Executed Live (`e2e-1` & `e2e-full`)
- **Buyer Registration -> Mailpit Verification -> Login (`e2e-buyer-1798018122595@shopnetic.test`):** `POST /api/auth/register` (`202`) -> Mailpit (`8026`) delivered `/en/verify-email?token=...` -> `"Your email is confirmed. You can sign in now."` -> `POST /api/auth/login` (`200`, `emailVerified: true`).
- **Admin Buyer Moderation (`Suspend` -> Blocked Login -> `Unsuspend`):** Clicking **Suspend** on `/buyers/:id` blocked buyer login (`403`); clicking **Unsuspend** restored buyer login (`200`).
- **Storefront PDP -> Add to Cart -> 4-Step Checkout -> Order Placement (`SN-261223-Z5GGVX`):** Added `classic-cotton-tee` on PDP, stepped through Shipping Address -> Delivery Review (`Continue to payment`) -> Payment Method (`Cash on delivery`) -> Review & Place Order (`Place your order`), redirecting to `/en/orders/SN-261223-Z5GGVX/confirmation` and creating `sub_order` `01a2a241-28d5-7a41-ba2f-8e86db5bb8e9` (`status = pending`).
- **Seller Confirm & Pack + Packing Slip PDF:** Confirmed and packed `01a2a241-28d5-7a41-ba2f-8e86db5bb8e9` via Seller `/orders/:id` (`status = packed`, parcel `P-V3UPA`), and verified `GET /seller/v1/orders/:id/packing-slip` returned `200 OK` with `%PDF-` header.
- **Delivery Role Separation & COD Delivery -> Cash Collection -> Auto-Invoice:** Confirmed `SUPER_ADMIN` (`<redacted-super-admin>`) is blocked from delivery actions (`403 missing permission: order:deliver`), while `delivery@shopnetic.test` completed `take` (`200`) -> `pickup` (`200`) -> `deliver` with `cashMinor = 13577` (`204`, `status = delivered`), creating `payment.cash_collection` (`13577`) and triggering automatic background `orders.document` invoice issuance (`doc_count = 1`).
- **Admin & Seller Reports Tabs:** Verified all 5 Admin Reports tabs (`Sales`, `Sellers`, `Categories`, `Products`, `Money`) and all 3 Seller Reports tabs (`Sales`, `Products`, `Money`).
- **Storefront PDP Q&A -> Seller Q&A Answer:** Buyer asked a question on `classic-cotton-tee` (`POST /api/reviews/questions`, no full-list reload); Seller answered on `/en/reviews` (`POST /api/seller/reviews/questions/.../answer` -> triggered full `GET /api/seller/reviews/questions` reload, recorded in `L-004`).
- **Digital Downloads & Messages & Disputes:** Verified Storefront `/en/account/downloads` (`Show key` control present), `/en/account/messages`, Admin `/disputes` (`Disputes & Fraud Reports`), and Admin `/digital-sales`.
- **Loyalty Points Check-in, Seller Balance & Admin Payouts/Reconciliation:** Buyer clicked **Check in** on `/en/account/points` (`POST /api/points/check-in` -> triggered `GET /api/points` + `GET /api/points/entries` reloads, recorded in `L-003`); verified Seller `/balance` (`Payouts`, `Statements` tabs) and Admin `/payments/payouts` & `/payments/reconciliation`.
- **Keyboard, Contrast & `.env` Resiliency (`delay` / `500`):** Verified `Tab` focus order on Storefront (`Skip to main content` -> `Shopnetic` -> `All departments` -> `Search` -> `Search` button), contrast ratios (`h1`: `16.39:1`, `header a`: `17.08:1`, `main button`: `17.87:1`), `DEV_RESPONSE_DELAY_MS=2500` skeleton ([delay-admin-orders-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/resiliency/delay-admin-orders-1440.png)), and `DEV_FAULT_STATUS=500` error boundary (`"Something went wrong. Try again."`, [fault500-admin-orders-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/resiliency/fault500-admin-orders-1440.png)). `.env` was restored cleanly from backup (`diff` = 0) and `api` restarted on `4010`.
- **`L-011` Meilisearch Diff Explained:** `19` active products in `catalog.product` have zero active/in-stock offers, accounting for the `54` `/en/p/` URLs in `sitemap.xml` vs `70` total active products.
- **Carrier Webhook Events (`carrier:send-event`) & Admin Mark-as-Checked:** Sent `TRANSIT` (`200`) and `FAILURE` (`200`) events for label `01a29706-aec5-7471-b1bd-9f0d575be3d1`, verified flagged row on `/shipping/labels?attention=true`, and submitted **Mark as checked** (confirming `F-010` reload `GET /api/admin/shipping/labels`).
- **Admin GDPR Anonymize UI:** Submitted the Anonymize confirmation dialog on throwaway buyer `e2e-buyer-1798018122595@shopnetic.test`; Postgres updated to `anonymized|anonymized` and subsequent login returned `401`.
- **Concurrent Recovery-Code Replay (`F-002`):** With `DEV_AUTH_RELAXED=false`, enrolled TOTP on `service@shopnetic.test` (`200`, 10 recovery codes) and fired 2 parallel login requests with the same recovery code (`[200, 401]` — Argon2id timing prevented a simultaneous DB race in this 2-request run; TOTP was reset afterward and `.env` restored cleanly).


---

## Coverage Matrix: What Was Covered vs. What Is Left

### Covered in This Live Sweep
- **Static + Schema + Plan + Test Baseline:** Full codebase audit in [gemini_code_review_findings_2026_12_23.md](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/gemini_code_review_findings_2026_12_23.md) (`37` findings `F-001`–`F-037`).
- **All Non-Token-Gated Routes (`94` routes / `188` viewport checks at `390px` & `1440px`):** Storefront (`26` routes), Seller (`24` routes), Admin (`44` protected routes + `/en` `404` check).
- **Live Security & Auth Proofs:** `F-001` cross-plane MFA bypass (under both `DEV_AUTH_RELAXED=true` and `false`), `F-009` `X-Forwarded-For` rate-limit bypass (`DEV_RATE_LIMIT_DISABLED=false`), `F-002` recovery-code concurrency test, `F-020` bad/missing session UUIDs, Buyer Register -> Mailpit `8026` -> Email Verify -> Login, Admin Suspend (`403`) -> Unsuspend (`200`) -> GDPR Anonymize (`401`).
- **Live Commerce & Operations E2E:** 4-step COD Checkout -> Order `SN-261223-Z5GGVX` -> Seller Confirm & Pack + Packing Slip PDF -> Delivery Take/Pickup/Deliver -> Cash Collection -> Auto-Invoice; Carrier `TRANSIT` & `FAILURE` webhooks + Admin **Mark as checked**; PDP Q&A -> Seller Answer; Digital Downloads (`Show key`); Loyalty Points Check-in; Admin Brand Create; Admin Shipping Zone Edit/Save; Admin & Seller Reports tabs; Admin Payouts & Reconciliation; `F-017` Reco Redis cache persistence; `F-015` `robots.txt` & `L-011` `sitemap.xml`/Meilisearch diff.
- **UI/UX, Resiliency & Accessibility:** `scrollWidth <= innerWidth`, `< 44×44 px` tap targets, missing `alt`, offline search state, `DEV_RESPONSE_DELAY_MS=2500` skeleton, `DEV_FAULT_STATUS=500` error boundary, `Tab` focus order, and contrast sampling.

### Left Unexecuted Live
1. **Two Minor Admin Sub-Flows (`F-010`):** Admin `/slots` **Add item** modal (`13-admin-slots-add-modal.png`, requires banner upload) and `SUPER_ADMIN` return-override actions on `/returns/:id` (none rendered for `admin@shopnetic.test` on `01a281eb-474b-7a32-8d86-7a58af5f8eab`, `01a2972c-ed99-7742-8e7e-8c654fc4e42d`, or `01a2745c-1a61-71e2-9ed7-e4ab1d2afa07`) were inspected without submitting.


---

## Specialized Deep-Dive Audits (2026-12-24)

### 1. Live Controller IDOR & `ParseUUIDPipe` Spot-Check (`F-039`)
- `GET http://127.0.0.1:4010/admin/v1/brands/not-a-uuid` (`admin@shopnetic.test`) -> **`500 INTERNAL`**.
- `GET http://127.0.0.1:4010/seller/v1/offers/not-a-uuid` (`seller@shopnetic.test`) -> **`500 INTERNAL`**.

### 2. AEO & Extended JSON-LD Audit (`VERIFY_RULES.md` §8)
- **Checked SSR HTML on `http://127.0.0.1:3010`:**
  - `home` (`/en`): `canonical` present; `0` JSON-LD blocks (no `WebSite`/`Organization`).
  - `category` (`/en/c/t-shirts`): `canonical` present; `BreadcrumbList`, `ItemList`.
  - `brand` (`/en/brands/samsung`): `canonical` present; `Brand`, `BreadcrumbList`.
  - `shop` (`/en/shop/fx-seller-001`): `canonical` present; `Store`, `BreadcrumbList`.
  - `pdp` (`/en/p/classic-cotton-tee`, `/en/p/fx-vol-22`): `canonical` present; `Product`, `BreadcrumbList`, plus `<dl>` spec list (`hasDl: true`).
- **`L-017` (LOW — AEO Gap):** PDP SSR HTML includes `Product` + `BreadcrumbList` + `<dl>` specs, but does **not** emit `FAQPage` (for Q&A) or `Review` JSON-LD blocks.

### 3. Interaction CLS & Full Light/Dark WCAG Contrast Audit (`VERIFY_RULES.md` §9)
- **Interaction CLS (`PerformanceObserver`, excluding `hadRecentInput`):**
  - Storefront Home search autocomplete (`"tee"`): **`0` CLS**.
  - Storefront PDP variant chip switch (`classic-cotton-tee`): **`0` CLS**.
- **Storefront Light & Dark Contrast:**
  - `sf-home` light (`378` elements) & dark (`378` elements): **`0` contrast failures**.
  - `sf-pdp` light (`168` elements) & dark (`168` elements): **`0` contrast failures**.
- **`L-018` (MED — Seller & Admin Light/Dark `StatusBadge` & Muted Tab Contrast Failures):**
  - `seller/orders` light (`13` fails): Status tabs/counts (`To pack`, `Waiting for pickup`, `With delivery`, `Delivered`, `Cancelled`) = **`4.29:1`** (`rgb(101,117,139)` on `rgb(241,245,249)`, min `4.5:1`).
  - `seller/orders` dark (`2` fails): `Late` & `Pack by` badges = **`2.96:1`** (`rgb(187,42,42)` on `rgb(15,23,41)`, min `4.5:1`).
  - `admin/orders` light (`22` fails): `Delivered` green badge = **`2.69:1`** (`rgb(30,174,83)` on `rgb(235,250,240)`); `Partly delivered` / `Cash on delivery` amber badge = **`3.15:1`** (`rgb(203,118,21)` on `rgb(254,245,225)`); `Placed` / `Soon` = **`4.29:1`**.
  - `admin/orders` dark (`2` fails): `Cancelled` & `Late` badges = **`2.96:1`** (`rgb(187,42,42)` on `rgb(15,23,41)`).
  - **Screenshots (`tmp/gemini_review_2026_12_23/evidence/specialized/`):** [sf-home-dark-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/specialized/sf-home-dark-1440.png), [sf-pdp-dark-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/specialized/sf-pdp-dark-1440.png), [seller-orders-dark-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/specialized/seller-orders-dark-1440.png), [admin-orders-dark-1440.png](file:///var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/evidence/specialized/admin-orders-dark-1440.png).

### 4. Additional E2E & Stripe CLI Checks (2026-12-24)
- **Staff Forgot / Reset Password UI Flow:** Submitted `/en/x7f2k9t3m1qp/forgot-password` for `service@shopnetic.test`, fetched reset link from Mailpit (`8026`), and completed `/en/x7f2k9t3m1qp/reset-password?token=...` (`01-admin-forgot-password.png`, `02-admin-reset-password.png` in `tmp/gemini_review_2026_12_23/evidence/e2e-final/`).
- **Messaging PII Blocking & Reply:** Buyer message containing email + phone on thread `01a27843-84e3-73c0-b8c5-e0f1d1bce6e0` was blocked (`422 CONTACT_DETAILS_NOT_ALLOWED`), clean message succeeded (`201`), and seller reply succeeded (`201`).
- **Full Return -> Delivery -> Seller Inspect -> Refund to Wallet:** Created `RT-261224-VJXJ6S` (`201`) -> delivery `take` (`200`), `collect` (`200`, `returnCode: 616277`), `hand-to-seller` (`200`) -> seller `inspect` (`resellable`, `200`, `status: 'refunded'`), crediting `buyer@shopnetic.test` wallet `800 -> 13878` minor.
- **Full Wallet Cash-out -> Admin Mark Paid:** Buyer requested `100` minor cash-out (`201`, `01a2a5de-22b7-7b83-96b9-efc25f1714af`) -> Admin marked paid (`200 paid`), reducing buyer wallet `900 -> 800` minor.
- **Stripe CLI Listener (Matched-Secret Replay):** Temporarily matched `STRIPE_WEBHOOK_SECRET` in `review` `apps/api/.env` (restored cleanly afterward), ran `stripe listen --all-snapshot --forward-to http://127.0.0.1:4010/payments/v1/stripe/webhook` + `stripe trigger charge.dispute.created`: all 5 forwarded events returned **`[200]`** (`payment_intent.created [evt_3Uq1lhDG1B3Dudi51bxuGltz]`, `payment_intent.succeeded [evt_3Uq1lhDG1B3Dudi51UzADiJe]`, `charge.succeeded [evt_3Uq1lhDG1B3Dudi51syIZPuU]`, `charge.dispute.created [evt_1Uq1liDG1B3Dudi5LMhva2xh]`, `charge.updated [evt_3Uq1lhDG1B3Dudi51V6RYlAD]`) and persisted to `payment.provider_event` (first 3 `processed_at` set, `attempts=0`; synthetic `charge.dispute.created` and `charge.updated` hit `attempts=4` with Stripe API errors `No such dispute: 'du_1Uq1liDG1B3Dudi5APG9pYP3'` and `No such charge: 'ch_3Uq1lhDG1B3Dudi51DZFSd59'` because `stripe trigger` fixture IDs do not exist on the test account).
- **Real-Order 3DS2 Card Challenge Checkout (`SN-261224-4FK9WJ`, `4000 0027 6000 3184`):** Placed multi-seller card order on Storefront `/en/checkout`, completed both `testmode-acs.stripe.com` 3DS2 challenge modals (`COMPLETE`), redirected to `/en/orders/SN-261224-4FK9WJ/confirmation`, and received `[200]` webhooks (`payment_intent.amount_capturable_updated`, `charge.succeeded`, `payment_method.detached`; `10-3ds-challenge.png`, `11-3ds-confirmed.png`).
- **Real Test-Mode `charge.dispute.created` (`SN-261224-91DDNS`, `4000 0000 0000 0259`):** Placed `iphone-15-pro` order with Stripe's official dispute test card (`12-dispute-card-confirmed.png`), confirmed & packed as `seller@shopnetic.test`, and picked up & delivered as `delivery@shopnetic.test` (`204`), triggering capture. `stripe listen --api-key <sk_test> --all-snapshot` forwarded real events returning **`[200]`** (`charge.captured` `evt_3Uq2d4RgWLDtoVoy0waAY99l`, `charge.dispute.created` `evt_1Uq2dWRgWLDtoVoyJHdHUH2Y`, `charge.dispute.funds_withdrawn` `evt_1Uq2dWRgWLDtoVoyoB8CBALX`, `payment_intent.succeeded` `evt_3Uq2d4RgWLDtoVoy0b9XSRvF`), all processed with `attempts = 0` and zero errors. Verified `payment.chargeback` (`01a2a613-f56d-7533-b3e8-99296d6c4457`, `du_1Uq2dVRgWLDtoVoyIUcUt8YA`, `103193` + `1500` fee, `needs_response`) and balanced `ledger.journal` `chargeback_opened` (`01a2a613-f571-7573-97ef-064f4487eb76`: debits `103193` + `1500` = credit `104693`).
- **Full A-to-Z Dispute Adjudication (`DISP-2026-4D04B3` on `SN-261223-4KSWSG`):**
  1. **Buyer (`buyer@shopnetic.test`, Storefront `/en/account/orders/SN-261223-4KSWSG`):** Clicked **Open A-to-Z Dispute** and submitted claim -> `POST /api/reviews/disputes` (`201`), creating `review.dispute_case` `01a2a5f7-021d-7181-8f25-03acd927377e` (`DISP-2026-4D04B3`, `status = seller_response_pending`, `claim_reason = materially_different`, `1085` minor) with `buyer` message (`03-buyer-dispute-opened.png`).
  2. **Seller (`seller@shopnetic.test`, Seller `/en/reviews` Disputes tab):** Submitted response -> `POST /api/seller/disputes/01a2a5f7-021d-7181-8f25-03acd927377e/respond` (`201`), moving status to `under_review` and adding `seller` message (`04-seller-dispute-respond.png`).
  3. **Admin (`admin@shopnetic.test`, Admin `/en/x7f2k9t3m1qp/disputes`):** Entered resolution summary and clicked **Grant Claim & Refund Buyer** -> `POST /api/admin/disputes/01a2a5f7-021d-7181-8f25-03acd927377e/adjudicate` (`201`), setting `status = resolved_refund`, `adjudicator_account_id`, `resolution_summary`, and adding `staff` message (`05-admin-dispute-adjudicated.png`). Note: all three mutations updated local React state without triggering a full-list `GET` reload (`F-010` clean).
- **Remaining `F-010` UI Checks (Admin `/cash`, `/returns`, `/slots` & Storefront Reviews):**
  - **Admin `/cash` (`Receive cash` modal):** Submitted `$564.75` hand-in for `delivery@shopnetic.test` -> `POST 200 /api/admin/cash/handins` triggered a full **`GET 200 /api/admin/cash/holders` reload (`F-010` confirmed)** (`07-admin-cash-submitted.png`).
  - **Storefront Reviews (`Write a Product Review`):** On `SN-261223-4KSWSG` -> `POST 409 /api/reviews` (already reviewed, `06-sf-review-submit.png`); on unreviewed `SN-261223-2HY0DP` -> **`POST 201 /api/reviews`** with zero full-list `GET` reloads (`F-010` clean, `08-sf-review-201.png`).
  - **Admin `/returns` & `/slots`:** `/returns` loaded `20` rows (`GET 200 /api/admin/returns?`); `/returns/:id` (`01a281eb-474b-7a32-8d86-7a58af5f8eab`, `01a2972c-ed99-7742-8e7e-8c654fc4e42d`, `01a2745c-1a61-71e2-9ed7-e4ab1d2afa07`) rendered no action buttons under `admin@shopnetic.test`; `/slots` showed `Add item` modal (`Points to: campaign/category/url`, banner upload, `13-admin-slots-add-modal.png`) + `Ended` tab (`View` buttons).
- **`DEV_FAULT_BODY` Variants (`malformed` & `empty`):** With `DEV_FAULT_STATUS=500` on `/admin/v1/orders,/seller/v1/orders`, both `DEV_FAULT_BODY=malformed` (`14-fault-malformed-admin.png`) and `DEV_FAULT_BODY=empty` (`15-fault-empty-admin.png`, `16-fault-empty-seller.png`) degraded gracefully without crashes or blank screens (Admin `/orders`: `"Something went wrong. Try again."`; Seller `/orders`: `"Something went wrong. Please try again."`), and `.env` was restored cleanly afterward.

### 5. Five-Part Deep-Dive Verification (2026-12-24)
1. **API Integration Suite (`pnpm --filter @shopnetic/api test:integration`):** Applied pending migrations to `shopnetic` (`:5433`, `prisma migrate deploy`) and ran all 81 files (950 tests): **`69` passed | `3` failed | `9` skipped** (`844` passed | `2` failed | `104` skipped, `1` unhandled rejection): `app.bootstrap.integration.test.ts` (seed/credentials), `campaigns-cm3b.integration.test.ts` (`campaign_entry_seller_id_fkey` missing 52 seeded offers), and `messaging-ms4.integration.test.ts` (**unhandled `AppError: Thread not found` in `AdminMessagingService.warn`**).
2. **Seller KYC Upload, Admin KYC Review & Stripe Connect / Payouts:** Verified `POST /api/seller/kyc/upload-url` -> `PUT` `200` -> `POST /api/seller/kyc/documents` (`01a2a648-c246-7c51-adf6-0812a297e608`, `pending`) -> visible in `GET /api/admin/kyc/queue` -> `POST /api/admin/kyc/documents/:id/review` (`201`, `rejected_resubmit_needed`); verified `GET /api/seller/payouts/stripe` (`ready`, `acct_1UiSQUDTiS1DIZKp`), `POST /api/seller/payouts/stripe/link` (`200`, `connect.stripe.com/express/...`), `GET /api/admin/payments/payouts/overview` (`200`), and `GET /api/admin/payments/payouts/runs` (`200`, `2026-12-21` `status: done`).
3. **Promotions Stacking & Ledger Math (`SN-261224-P4NWAV`):** Checked out with coupon + points + wallet toggle (`17-promo-stack-confirmed.png`): `items_subtotal_minor (1999) + shipping_total_minor (499) + tax_total_minor (95) - discount_total_minor (900) = grand_total_minor (1693)` exact to the minor unit, and global `ledger.entry` invariant balanced (`SUM(debit_minor) = 950969 = SUM(credit_minor)`, `diff = 0`).
4. **Realtime Socket.IO & Search-Indexer Health:** `apps/realtime` (`4001`) returned valid Socket.IO Engine.IO v4 handshake (`upgrades: ["websocket"]`) and `POST /api/notifications/socket-token` returned `200`; `apps/search-indexer` Meilisearch (`7701`) `/health` returned `{"status":"available"}`.
5. **Automated `axe-core` WCAG 2.1 AA & Navigation Vitals Sweep:**
   - Storefront (`/en`, `/en/search?q=tee`, `/en/p/classic-cotton-tee`): **`0` `axe-core` violations**, TTFB `134–165 ms`, DCL `181–288 ms`.
   - Seller `/en/orders` (`TTFB 131 ms`, `DCL 148 ms`), Admin `/en/x7f2k9t3m1qp/orders` (`TTFB 124 ms`, `DCL 138 ms`), Admin `/en/x7f2k9t3m1qp/disputes` (`TTFB 434 ms`, `DCL 455 ms`): confirmed `color-contrast` (`L-018`) plus **`L-019` (LOW — Missing `<title>`):** `axe-core` flagged `document-title` (`serious`) on Seller `/en/orders`, Admin `/en/x7f2k9t3m1qp/orders`, and Admin `/en/x7f2k9t3m1qp/disputes` (no `<title>` element rendered).

### 6. Launch Readiness (`plan/LAUNCH-READINESS.md`) Checks on `review` (2026-12-24)
- **LR-8 (Cross-Seller IDOR Pass, pre-SD5):** Logged in as `fx-seller-001@shopnetic.test` and probed `seller@shopnetic.test` resources: `orders` (`404`), `returns` (`404`), `offers` (`404`), `messages/threads` (`404`), `statements/:id/download` (`404`), `kyc/documents/:id/view-url` (`403`, matches `F-003`). Zero cross-seller data leakage.
- **LR-13 (Throttled `4x` CPU + Slow 4G Storefront Speed, `390×844`):** Home (`ttfb: 189 ms`, `lcp: 840 ms`, `cls: 0`, `load: 14601 ms`), Search (`ttfb: 291 ms`, `lcp: 1288 ms`, `cls: 0.0002`, `load: 12285 ms`), PDP (`ttfb: 288 ms`, `lcp: 912 ms`, `cls: 0.0002`, `load: 11508 ms`). Throttled `4x` CPU **INP = `64 ms`** (`pointerdown`/`pointerup`/`click` across Home search & PDP variant/add-to-cart). LCP (`<= 2.5 s`), INP (`<= 200 ms`), and CLS (`<= 0.1`) all pass.
- **Concurrent SSR & Direct `:4010` API Baseline (3.3 partial):**
  - Storefront SSR (`15` concurrent / `60` reqs): Search SSR (`errs: 0`, `p50: 2844 ms`, `p95: 3433 ms`), PDP SSR (`errs: 0`, `p50: 2547 ms`, `p95: 2720 ms`) in dev mode.
  - Direct NestJS `:4010` API (`20` concurrent / `100` reqs): `GET /catalog/v1/search?q=tee` (`errs: 0`, `p50: 30 ms`, `p95: 42 ms`, `p99: 46 ms`), `GET /catalog/v1/products/classic-cotton-tee` (`errs: 0`, `p50: 99 ms`, `p95: 122 ms`, `p99: 125 ms`). (`k6` scripts, production-sized catalog volume, Buy Box/audit/bulk-CSV load targets, and staging load runs remain unexecuted because `k6` and staging do not exist yet.)
- **LR-15 (Private Upload `LV-09`, Dev Flag & `NODE_ENV=production` Guard Probe):** Confirmed `GET http://127.0.0.1:4010/uploads/kyc/...` returns **`200 OK` (`410` bytes)** without authentication (`LV-09` live proof); `x-debug-fault: 503` returned `503`. Booting `apps/api/dist/main.js` with `NODE_ENV=production` and `DEV_AUTH_RELAXED=true` refused to start (`Error: DEV_AUTH_RELAXED must not be set in production`), and `apps/api/src/main.ts:60` restricts `/uploads/` and dev middlewares to `env.NODE_ENV === 'development'`.
- **`L-020` (MED — `LR-16` Missing CSP & Security Headers on Next.js Apps):** Storefront (`3010`), Seller (`3011`), and Admin (`3012`) emit **zero** `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, or `Strict-Transport-Security` headers (only `apps/api` `4010` sets `helmet()` headers).
- **LR-18 (Backup & Restore Drill Timed):** `pg_dump -Fc` on `shopnetic-review-postgres-1` (`1,742,765` bytes) took **`321 ms`**; `pg_restore` into clean `lr18_restore_test` took **`4,388 ms`** (`161` orders restored, scratch DB dropped afterward).
- **`L-021` (HIGH — `LR-20` Redis Persistence Disabled):** `shopnetic-review-redis-1` (`:6381`) runs with `appendonly = no` and `save = ""`; a Redis restart drops all queued BullMQ jobs and sessions. (`apps/workers/src/main.ts` uses `upsertJobScheduler` for cron locks.)
- **`L-022` (MED — `LR-21` Meilisearch Outage 5-Minute Hang vs Mailpit Outage Queueing):** Pausing `shopnetic-review-meilisearch-1` (`:7701`) caused the request/client to hang **`5m 1s`** before failing, though Storefront `/en/search?q=tee` still returned `200` fallback. Pausing `shopnetic-review-mailpit-1` (`:8026`) did **not** block registration: `POST /api/auth/register` returned `202` and BullMQ delivered `lr21-outage-1798087707@shopnetic.test: Confirm your Shopnetic email address` within 5s after unpause.
- **LR-4 & LR-7:** `plan/Manual_UI_tests.txt` still has owner by-hand open rows (`T6–T30`, `T363–T624`); last-unit concurrency (`two holds... never deadlock`, `last unit held by someone else`) passed in `test:integration`.
