# 43 — Admin Buyer and Seller Management

Status: SHIPPED 2026-12-02 (owner decisions in section 0; BM1–BM4 verified on review, some manual steps open in section 7). Where section 0 and an older doc disagree, section 0 wins.  
Related: `03-users-and-rbac.md`, `06-features-admin.md`, `12-cart-checkout-orders.md`, `15-realtime-and-notifications.md`, `34-discount-and-promotion-engine.md`, `35-reviews-ratings-and-disputes.md`, `42-order-lifecycle.md`

Shorthand used in this file: **BM-D** = owner decision, **BM1…BM4** = build batches, "final parcel" = a parcel in `delivered`, `cancelled` or `returned`.

---

## 0. Owner decisions (2026-12-01)

| # | Decision |
|---|---|
| BM-D1 | Buyer actions: **Suspend** (reversible) and **Ban** (permanent). Service Admin, Admin and Super Admin may suspend and reinstate; only Super Admin may ban or lift a ban. A reason is required for every action (kept in the audit log). |
| BM-D2 | Open orders: when the buyer has parcels that are not final, the suspend/ban dialog lists them and asks "Also cancel parcels that have not been picked up" (refund and points back as a normal cancel). Without open parcels the dialog does not ask. Parcels already on the way always continue. |
| BM-D3 | GDPR: admin **Anonymize** (Super Admin) and self-serve **Delete my account** on `/account`. Both clear personal data and keep orders and ledger rows. Cannot be undone. Not allowed while a parcel is not final or a dispute is open. |
| BM-D4 | Self-serve delete has a 7-day cool-off. Signing in during the cool-off cancels it, but the sign-in page first shows "Your account is set to be deleted on <date>. Sign in and keep your account?" with a confirm button; only the confirm signs in and cancels. Emails: when requested, when cancelled, when done. |
| BM-D5 | Store credit is dropped. Goodwill is a points adjustment (C6, already built and audited). plan/06 is updated. |
| BM-D6 | Seller rating = the average stars of verified reviews on items bought from that seller in the last 12 months, with the count. Shown on the shop page, PDP "Sold by" and the admin seller page. No new buyer form. |
| BM-D7 | Suspending or banning an account that also owns a seller blocks **buying only**: checkout, reviews, Q&A, reports, check-in and points. The seller portal keeps working; seller problems use the existing seller status (suspend / offboard). |
| BM-D8 | The buyer gets an email when suspended, banned, reinstated or unbanned (locked, not in preferences). The admin may add an optional "Note to the buyer"; only that note goes in the email. The required reason stays internal. |
| BM-D9 | A suspended or banned buyer who does not own a seller cannot sign in ("Your account is suspended. Contact support."); all sessions end at the action. Open parcels still send their emails. |
| BM-D10 | Anonymize expires the buyer's remaining points with a normal `points_expire` journal (balance 0). |
| BM-D11 | Claude builds each batch in main; the owner commits and refreshes review; Claude checks it live on review. |

---

## 1. What exists already

- Login and every API call refuse accounts whose `identity.account.status` is not `active` (`identity.service.ts`, `actor.service.ts`). Statuses `locked`, `disabled`, `anonymized` exist; staff use them, buyers don't yet.
- Seller status moderation (`draft → in_review → approved / suspended / offboarding / closed`) with reason, OCC, outbox and audit; a suspended seller's shop is 404, carts block its items, open parcels are still fulfilled (plan/06, plan/42).
- Admin "Buyer points" (`/points`) finds a buyer by email (C6).
- Permissions: `buyer:manage` (Admin, Super Admin), `points:adjust`.
- Product ratings (`rating_avg`, `rating_count` on product) from verified reviews (plan/35). No seller rating.

## 2. Buyer status (BM-D1, BM-D7)

A new `buyer_status` on the account, separate from `account.status` (which also guards the seller portal):

| buyer_status | Meaning |
|---|---|
| `active` | Normal. |
| `suspended` | Reversible. |
| `banned` | Permanent; only Super Admin lifts it. |
| `deletion_scheduled` | Self-serve delete requested; `deletion_due_at` set (BM-D4). |
| `anonymized` | Personal data cleared (BM-D3); final. |

- **Account without a seller**: `suspended`/`banned` → sign-in refused with `ACCOUNT_SUSPENDED` / `ACCOUNT_BANNED` ("Your account is suspended. Contact support."), all sessions revoked at the moment of the action.
- **Account that owns a seller**: sessions stay; buyer-only endpoints answer `403 BUYER_BLOCKED` (create/hold/place checkout, apply code, set points, review/Q&A/report writes, check-in). Order pages, cancel of own parcels and opening a dispute on an existing order stay allowed.
- Every change writes `identity.audit_event` (`buyer.suspended`, `buyer.reinstated`, `buyer.banned`, `buyer.unbanned`, `buyer.anonymized`, `buyer.deletion_requested`, `buyer.deletion_cancelled`) with before/after and reason.
- Changes use `expectedUpdatedAt` (409 `CONFLICT` on stale writes).

## 3. Admin screens

- **Buyers list** `/buyers` (`buyer:manage`; Service Admin read-only + suspend): search by email, name or order number (debounced); status tabs All / Active / Suspended / Banned / Deletion scheduled / Anonymized; columns email, name, joined, status, orders, last order, points; scroll-load.
- **Buyer page** `/buyers/:id`: profile (email, verified, joined, last sign-in, time zone), status with history, orders (links to admin order page), points (links to `/points`), saved addresses, reviews/Q&A/reports/disputes counts with links, active sessions count. Actions by permission: Suspend, Reinstate, Ban, Lift ban, Anonymize. "Sales tax" card (`33` TX-T18): tax-exempt state, reason, end date, who and when; Mark / Edit / Remove with `buyer:tax` (Admin, Super Admin), audited as `buyer.tax_exempt_set` / `buyer.tax_exempt_removed` (not in the status history). Anonymize clears the exempt fields.
- **Action dialog**: reason (required, 3–500), "Note to the buyer" (optional, 0–500, goes in the email, BM-D8), open-parcel checkbox only when there are non-final parcels (BM-D2), Anonymize needs typing the buyer's email.
- Admin seller page: seller rating line (BM-D6).

## 4. GDPR anonymize and self-serve delete (BM-D3, BM-D4)

Anonymize clears, in one transaction:
- account email → `deleted-<id>@anonymized.invalid`, password and verification tokens removed, `buyer_status = anonymized`, `account.status = anonymized` (unless the account owns a seller — then refused: close the seller first);
- saved addresses deleted; order `shipping_address` snapshots keep only city, state, postal code, country (tax/legal); name, lines, phone cleared;
- review and Q&A author shown as "Former customer" (text stays, it is public content about a product);
- sessions, push subscriptions, notification preferences, cart, saved-for-later, alerts deleted;
- points left are expired with a `points_expire` journal (balance 0, ledger stays balanced);
- orders, parcels, payments, ledger, disputes and reports stay (legal records).

Self-serve: `/account` → "Delete my account" → password + type `DELETE` → `deletion_scheduled`, due in 7 days, email. The nightly worker anonymizes due accounts (re-checking open parcels/disputes; if blocked, it waits and emails the buyer once). Sign-in during the cool-off: login page shows the BM-D4 confirm; confirm cancels and signs in, email "Deletion cancelled".

## 5. Seller rating (BM-D6)

- `seller.rating_avg` (Decimal 3,2) and `seller.rating_count`, recalculated when a verified review on a parcel of that seller is created, edited, hidden or restored, and nightly (the 12-month window moves).
- Shown: shop page header ("4.6 ★ (128 ratings)"), PDP "Sold by <seller> · 4.6 ★", admin seller page. Under 3 ratings: "New seller" instead of stars.
- Search index gets `buyBoxSellerRatingAvg` (the buy box seller's rating, null under 3 ratings) for later sorting (not used in UI yet).

## 6. Batches

| Batch | Content |
|---|---|
| **BM1** | Backend: migration (buyer_status enum + columns, seller rating columns), permissions (`buyer:suspend` for Service Admin+, `buyer:ban` and `buyer:anonymize` for Super Admin), sign-in/refresh gate and `BUYER_BLOCKED` guard, admin buyers API (list, detail, suspend/reinstate/ban/unban with open-parcel cancel), emails, audit. |
| **BM2** | Admin buyers list, buyer page and dialogs; storefront sign-in messages for suspended/banned; manual tests. |
| **BM3** | Split in two (2026-12-02): **BM3a** admin anonymize (the clearing step, Super Admin button, tests); **BM3b** self-serve delete with cool-off, sign-in confirm, nightly worker, emails, reusing BM3a's clearing step. |
| **BM4** | Seller rating: columns, recalculation, nightly job, shop/PDP/admin display, search field. |

Each batch is checked on review before the next starts.

### BM1 as built (2026-12-01)

- Migrations `20261209100000_buyer_status_enum`, `20261209101000_buyer_status`: `identity.account.buyer_status` (default `active`), `buyer_status_changed_at`, `deletion_due_at` (used by BM3); permissions `buyer:read` and `buyer:suspend` (Service Admin, Admin, Super Admin), `buyer:ban` and `buyer:anonymize` (Super Admin).
- Gate (`identity/buyer-gate.ts`): sign-in and session read refuse a suspended/banned buyer without a SELLER grant (`ACCOUNT_SUSPENDED`, `ACCOUNT_BANNED`); `ActorService` returns no actor for them, so a live access token stops working at once. `BuyerActiveGuard` answers `403 BUYER_BLOCKED` on checkout create/address/hold/place/code/points, review and Q&A writes, votes, photo upload, reports and check-in. Cart, order pages, parcel cancel and disputes stay open.
- Admin API `admin/v1/buyers`: `GET` list (search by email, address name or order number; status filter; cursor), `GET :id` (profile, sessions, counts, last 5 orders, open parcels, status history from the audit log, `allowedActions`), `POST :id/status` (`suspend | reinstate | ban | unban`, reason 3–500, optional note to the buyer, `cancelOpenParcels`, `expectedUpdatedAt`). One transaction: row lock, OCC, status, sign-out (no seller), parcel cancels before pickup (reason `other`, staff note "Buyer account blocked"), audit `buyer.*`, identity outbox `identity.buyer_status_changed`.
- Email: catalog `buyer.account_status` (email, locked) with cases `suspended`, `banned`, `reinstated`, `unbanned`; only the note goes in it. Built by `apps/workers/src/identity/buyer-dispatch.ts`.
- Storefront: sign-in messages for suspended/closed accounts; "You can't buy / do this with your account right now" in checkout, review, Q&A, report and check-in.
- Not in BM1: admin screens (BM2), anonymize and self-serve delete (BM3), seller rating (BM4).

### BM2 as built (2026-12-01)

- Admin `/buyers` (nav "Buyers" for Service Admin, Admin, Super Admin): search box (email, address name, order number; a typed full email is pinned first), status select (all five statuses; a select like Orders, not tabs), scroll by "Load more", refresh, offline banner.
- Admin `/buyers/:id`: header with status and the actions this staff member may take; profile (verification, phone, joined, last sign-in, devices, time zone, addresses, points with a link to Buyer points for Admin+); activity counts; parcels not finished (first 10, "Show all"); last 5 orders (links for Admin+, plain text for Service Admin); status history with staff email, reason, note and cancelled-parcel count.
- Action dialog: reason (3–500, staff only), optional note to the buyer (only this goes in the email), and for suspend/ban with open parcels a one-line summary, the "also cancel the N parcels not picked up yet" box and a collapsible scrolling list. A seller account sees that only buying stops. Stale data (409) closes the dialog and reloads; other errors stay in the dialog.
- API change: `GET admin/v1/buyers` pins an exact email match to the top of page 1 (never repeated on later pages).

### BM3a as built (2026-12-02)

- Contract: `POST admin/v1/buyers/:id/anonymize` with `reason` (3–500), `confirmEmail` (must match, case does not matter) and `expectedUpdatedAt`; detail adds `canAnonymize` (`buyer:anonymize` and not yet anonymized) and `anonymizeBlockers` (`open_parcels`, `open_disputes`, `owns_seller`; a `closed` seller does not block). Errors `BUYER_ANONYMIZE_BLOCKED` (409), `BUYER_CONFIRM_MISMATCH` (422); history shows `anonymize`. Anonymized email: `deleted-<id>@anonymized.invalid` (`anonymizedEmail`, `isAnonymizedEmail`).
- API `clearBuyerData` (in `admin-buyers.service.ts`, for BM3b's nightly job too), one transaction with the account row locked: email, phone, `status` and `buyer_status` = anonymized; credential, email tokens, TOTP/recovery codes, sessions, push subscriptions, notification preferences, bell notifications, saved addresses, cart and saved-for-later deleted; order `shipping_address` and checkout `address_snapshot` keep only city, state, postal code and country (`fullName`/`line1` empty, `line2`/`phone` null); points left expired per batch with `points_expire` journals (`expireAllPoints` in `@shopnetic/payments`). Orders, parcels, payments, ledger, disputes, reports, reviews and Q&A stay.
- Audit `buyer.anonymized` keeps the reason and counts only (addresses, orders, sessions, points), never the old email or name. No email is sent (the address is gone); BM3b's "done" email goes before clearing.
- Reviews and Q&A: the author of an anonymized account shows as `Former customer` (`maskEmail`).
- Invoices and credit notes (`46` INV-D13): left as issued, PDFs kept (legal obligation to keep tax documents). The anonymized buyer cannot sign in, so only seller and admin download them.
- Admin buyer page: "Anonymize" (Super Admin) opens a dialog listing what is cleared and kept and the points that expire; reason + type the email; when blocked it lists why and the button stays off; a block found on submit reloads the buyer and keeps the dialog open.
- Manual tests: `plan/Manual_UI_tests.txt` section 11 (T304–T306), plan/41 R9 (T307). The only seeded Super Admin is the owner's login, so T305/T306 are the owner's.

### BM3b as built (2026-12-02)

- Migration `20261210100000_buyer_deletion_wait`: `identity.account.deletion_wait_notified_at` (the "waiting" email went out for this request).
- Request: storefront `/account` → "Delete my account" → password + type `DELETE` → BFF `POST /api/account/deletion` → API `POST identity/v1/me/deletion`. A wrong password answers 422 (not 401, so the buyer is not signed out). Allowed only from `active`; an account that owns a seller (not closed) is refused (`BUYER_ANONYMIZE_BLOCKED`, `owns_seller`). One transaction: `deletion_scheduled`, `deletion_due_at` = now + 7 days, every session ended, audit `buyer.deletion_requested`, identity outbox `identity.buyer_deletion_changed` (`requested`). The page then loads `/account/deletion-scheduled?on=<date>` in full, signed out. Open parcels do not stop the request; the job waits for them.
- Sign-in during the cool-off: the right password answers 409 `ACCOUNT_DELETION_SCHEDULED` with `deletionDueAt`; the form shows "Keep your account?" with "Sign in and keep my account" (sends `keepAccount: true`: back to `active`, audit `buyer.deletion_cancelled`, outbox `cancelled`) and "Go back" (nothing sent). A wrong password still says the password is wrong. While scheduled the account has no actor and no session.
- Nightly job `buyer-deletion` (00:45 UTC, `apps/workers/src/identity/buyer-deletion-sweeper.ts`): for each due account, one transaction with the row locked: still scheduled and due → blockers (`open_parcels`, `open_disputes`, `owns_seller`) → if blocked, one "waiting" email per request; else BM3a's `clearBuyerData` (now in `@shopnetic/payments`, shared with the admin anonymize) and audit `buyer.anonymized` with no staff actor and `selfServe: true`.
- Emails (catalog `buyer.account_deletion`, email only, locked): `requested` (date, sign-in link), `cancelled`, `waiting`, `done`. `done` is sent after clearing to the address read before it, through `NotificationDispatchJob.emailTo` (the only job that sets it; the address lives in that queue job only). The dispatcher never mails an `@anonymized.invalid` address.
- Admin buyer page: "Deleted on <date>" for a scheduled account; history lines "Deletion requested by the buyer", "Deletion cancelled by the buyer", "Anonymized automatically after the cool-off".
- Templates: the four email texts are seeded by `db:seed` (`DEFAULT_NOTIFICATION_TEMPLATES`); without seeding the jobs carry a full fallback text.
- Manual tests: plan/41 R10 (T308–T311), `plan/Manual_UI_tests.txt` section 12 (T312).

### BM4 as built (2026-12-02)

- Migration `20261211100000_seller_rating`: `seller.rating_avg` (Decimal 3,2) and `seller.rating_count` (BM1 did not add them after all), plus an index on `review.product_review.order_line_id`.
- Rule (`recalculateSellerRatings` in `@shopnetic/payments`, shared by api and workers): published, verified-purchase reviews whose order line belongs to the seller's parcel, written in the last 365 days (`SELLER_RATING_WINDOW_DAYS`); average rounded to 2 decimals. Plain SQL so `seller.updated_at` (the seller edit guard) does not move, and a row is written only when its numbers change. One seller at a time locks the seller row, so reviews written at once all count.
- Recalculated in the same transaction as the product rating when a review is written, edited, hidden or published by staff, or hidden from a report.
- Nightly job `seller-rating` (01:15 UTC, `apps/workers/src/sellers/seller-rating-job.ts`): every seller in one statement, so reviews older than 12 months drop out. Right after deploy all sellers show "New seller" until the first run (or run the job once).
- Shown (`SELLER_RATING_MIN_COUNT` = 3, `hasSellerRating`): shop header "4.6 ★ (128 ratings)", PDP "Sold by <seller> · 4.6 ★" (main and other offers), admin seller window "Seller rating 4.50 ★ · 128 ratings" with the rule as a hint. Under 3: "New seller" (admin adds the count). Screen readers get "Seller rating 4.6 out of 5 from 128 ratings".
- Storefront pages are cached (PDP 60 s, shop page 300 s, as before), so a new rating shows within those times; nothing clears the cache on a review change, same as the product rating.
- Search: `buyBoxSellerRatingAvg` on the document and in `sortableAttributes`; picked up when a document is reindexed (a rating change alone does not reindex).
- Manual tests: plan/41 R11 (T313–T315), `plan/Manual_UI_tests.txt` section 13 (T316).

## 7. UI Tests Specification

### Group A — Buyers list and page
- A1 `/buyers` as Admin: search by email, name and order number (an exact email comes first); the status select filters; Load more; empty search text.
- A2 Buyer page shows profile, status history, orders, points, addresses, counts with working links.
- A3 Service Admin sees the list and Suspend/Reinstate only; no Ban, Lift ban, Anonymize.

### Group B — Suspend, ban, reinstate
- B1 Suspend a buyer with no open parcels: no parcel checkbox; reason required; the buyer is signed out and sign-in says the account is suspended; email arrives, with the note only if one was typed.
- B2 Suspend with open parcels: checkbox lists them; checked → unshipped parcels cancelled with refund and points back; parcels on the way continue.
- B3 Reinstate: sign-in works again; email.
- B4 Ban and lift ban as Super Admin; Admin cannot.
- B5 Suspend seller@ as a buyer: seller portal still works; checkout, review, Q&A, check-in answer "You can't buy with this account right now".
- B6 Two admins act at once: the second gets the conflict message and the fresh status.

### Group C — GDPR
- C1 Anonymize as Super Admin after typing the email: list shows "Anonymized", order pages keep totals and city/state only, reviews show "Former customer", points 0 with a journal.
- C2 Anonymize refused while a parcel is open or a dispute is open; refused for an account that owns a seller (not closed). The dialog lists why and the button stays off; Admin and Service Admin have no Anonymize button.
- C2b Anonymize needs a reason and the buyer's email typed (any case); a wrong email is refused; double click sends one request.
- C3 Self-serve delete: password + `DELETE`; signed out at once and a page shows the date; email. Wrong password, a shop owner and double submit are handled.
- C4 Sign in during cool-off: confirm screen with the date; confirm → signed in, deletion cancelled, email; going back does not sign in; a wrong password still says so.
- C5 After 7 days the worker anonymizes; with an open parcel it waits and emails once.

### Group D — Seller rating
- D1 Shop page and PDP show the seller rating and count; under 3 ratings "New seller".
- D2 A new verified review changes the rating; hiding it changes it back.
- D3 Admin seller window shows the rating and count with the rule as a hint; under 3 "New seller" with the count. A rating change does not move the seller's "Last updated".
- D4 Reviews older than 12 months, unverified or hidden reviews and other sellers' parcels do not count; the nightly job drops reviews that leave the window (integration tests only, not manual).

### Group E — Loading, Error & Network Resiliency
- E1 Buyers list: delay → skeleton; 500 → error with retry; offline → offline message; search debounced.
- E2 Action dialogs: double click sends one request; 409 shows the conflict and fresh data; 500 keeps the dialog open with the error. Anonymize: a block found on submit reloads and shows why, the dialog stays.
- E3 Storefront delete flow and sign-in confirm: offline and 500 messages, no double submit.


### Manual tests

Storefront steps live in plan/41 (R8–R11), admin steps in `plan/Manual_UI_tests.txt` (sections 10–13). Status on 2026-12-02: **Claude** = passed by Claude on review; **partly** = some steps passed, the rest is noted on the test; **owner** = not run yet (needs a Super Admin, a Service Admin, real parcels to cancel, DevTools offline, or a phone width).

| Group | Tests | Status |
| --- | --- | --- |
| A1–A3 list, page, roles | admin T297, T298, T301 | T297, T298 partly; T301 owner |
| B1, B3 suspend, reinstate, emails | admin T299; plan/41 T294 | partly |
| B2 suspend with parcels cancelled | admin T300 | owner |
| B4 ban, lift ban | plan/41 T295; admin T301 | owner |
| B5 seller account blocked as a buyer | plan/41 T296 | partly |
| B6 two admins at once | admin T302 | owner |
| C1, C2, C2b anonymize | admin T304–T306; plan/41 T307 | T304 Claude; T305–T307 owner |
| C3 self-serve delete | plan/41 T308 | partly |
| C4 sign in during the cool-off | plan/41 T309 | partly |
| C5 nightly anonymize | plan/41 T311; admin T312 | Claude |
| D1–D3 seller rating | plan/41 T313–T315; admin T316 | Claude |
| E1 list states | admin T303 | partly |
| E2 action dialogs | admin T299, T302 | partly |
| E3 delete flow offline, 390px | plan/41 T310 | owner |

## Changelog

- 2026-12-29 — Audit details of an erased buyer (owner, RV-31): 12 months after the erasure a nightly step replaces the email, name, street, postcode and phone in their own sign-up and address rows, the typed email in their failed sign-ins, and the IP address in those rows. Who, what, when and all staff actions stay. Privacy text: "When you delete your account we remove your personal details. Our security log keeps your email address, the addresses you had saved and the internet (IP) addresses of your devices for 12 more months, as proof if there is a dispute. After that they are erased."
- 2026-12-15 — `plan/48` MS4: buyer page and seller window show the messaging restriction (Restrict / Lift). Anonymize and the deletion sweeper also delete the buyer's message attachments from storage.
- 2026-12-14 — `47` RT4: new blocker `wallet_not_settled` (wallet balance not 0 or an open cash-out) for admin anonymize and the nightly `buyer-deletion` job; self-serve deletion answers 409 `WALLET_NOT_SETTLED` ("Pay out or settle the wallet first"). Review pending.
- 2026-12-09 — Anonymize leaves invoices and credit notes as issued (`46` INV-D13).

- 2026-12-08 — Section 3: buyer page "Sales tax" card (`33` TX1); anonymize clears the tax-exempt fields.
- 2026-12-02 — Section 7: D3, D4 added; "Manual tests" table maps every group to its plan/41 and `plan/Manual_UI_tests.txt` tests with status.
- 2026-12-02 — BM4 checked on review (plan/41 T313–T315, T316); note on the storefront page cache added to "BM4 as built".
- 2026-12-02 — BM4 built (seller rating, recalculation with reviews, nightly `seller-rating` job, shop/PDP/admin display, search field); "BM4 as built" in section 6. Search field renamed to `buyBoxSellerRatingAvg`.
- 2026-12-02 — BM3b built (self-serve delete, sign-in confirm, nightly `buyer-deletion` job, four emails); "BM3b as built" in section 6.
- 2026-12-02 — BM3 split into BM3a and BM3b; BM3a built (admin anonymize); "BM3a as built" in section 6.
- 2026-12-01 — BM1 and BM2 checked live on review (aabf293): suspend/reinstate, emails, sign-in block, seller account, resiliency.
- 2026-12-01 — BM2 built (admin buyers list, buyer page, action dialog); "BM2 as built" in section 6.
- 2026-12-01 — BM1 built (backend, gate, emails, storefront messages); "BM1 as built" in section 6.
- 2026-12-01 — Created with owner decisions BM-D1 to BM-D11 and batches BM1–BM4.
