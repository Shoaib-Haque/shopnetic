# Area A: identity / auth / RBAC / staff / sessions / audit log, buyer management, cart, checkout placement, recommendations v1

Read-only sweep of `/var/www/html/idea/shopnetic-review` (dev-shb, HEAD 1c2a0d99), 2026-12-23. Paths below are relative to that repo.

## Coverage

| Sub-area | Result |
|---|---|
| Buyer login, refresh, session read (`identity.service.ts`, `identity.controller.ts`) | checked, findings: F-001 (confirmed) |
| Staff login, TOTP, recovery codes, refresh (`staff-auth.service.ts`, `totp.service.ts`, `session.service.ts`) | checked, findings: F-001, F-002 (confirmed), ID-07 |
| Guards (`auth.guard.ts`, `staff-auth.guard.ts`, `buyer-active.guard.ts`, `actor.service.ts`) | checked, findings: F-001, ID-06 |
| Refresh rotation, grace window, reuse detection | checked, clean (except that rotate does not check the plane, which is F-001) |
| Email verify, password reset, staff invite tokens | checked, findings: ID-04 (invite). Password reset and verify are atomic. |
| Staff directory and lifecycle (`staff-accounts.service.ts`, `staff.controller.ts`) | checked, findings: F-020 (confirmed), ID-02 |
| Staff sessions UI (`apps/admin/src/features/staff-sessions`) | checked, findings: ID-08 |
| Audit log API and UI (`audit.controller.ts`, `features/audit-log`) | checked, findings: F-013 (confirmed, broader), ID-02 |
| RBAC catalog (`packages/auth/src/permissions.ts`) | checked, clean (`staff:manage` is Super Admin only) |
| Rate limit guard | checked, findings: F-009 (confirmed; the fix it suggests is not enough) |
| Idempotency service | checked, findings: F-022 (partly) |
| Addresses (`address.service.ts`) | checked, clean for IDOR, races (advisory lock) and OCC; PII in audit rows, see ID-01 |
| Admin buyer management (`admin-buyers.service.ts`, controller, `features/buyers`) | checked, findings: F-019 (confirmed, low), ID-01 |
| GDPR anonymize / self-serve deletion (`packages/payments/src/buyers/anonymize.ts`, `buyer-deletion.ts`) | checked, findings: ID-01 |
| Cart (`cart.service.ts`, `cart.controller.ts`, revalidation, schema and partial unique indexes) | checked, findings: F-021 (confirmed), ID-05, ID-06 |
| Checkout placement (`checkout.service.ts` placeOrder: locks, replay, reservation commit, order create, auth rows) | checked in part (lines 1963-2130, 2540-2760, 2810-3240), findings: F-030 (confirmed), ID-03. I did NOT read coupon/points/wallet/tax internals or the 3-D Secure resume path (`checkout.service.ts` 3400+) in full. |
| Recommendations capture, settings, clear history, rails cache (`reco.service.ts`, `reco-rails.service.ts`, `reco.controller.ts`) | checked, findings: F-017 (confirmed), ID-06 |
| RC5 admin Suggestions (`reco-admin.service.ts`, controller, `apps/admin/src/features/reco`) | checked, clean (OCC + FOR UPDATE on switches, audit in tx, cache version bump, local list patching, i18n, offline line) |
| Tests | checked for identity: F-034 identity part confirmed |
| Not covered | storefront auth/cart/checkout UI components, seller-plane auth BFF, realtime tickets, the `reco` workers jobs |

## Gemini findings

- **F-001 CONFIRMED (CRITICAL holds).** `identity.service.ts:129-191` `login` never checks `account.plane`. Invited staff accounts are `active` and have `emailVerifiedAt` set (`staff-invite.service.ts:110-112`), so they pass every buyer gate. `session.service.ts:305-307` mints the token with whatever audience the caller passes. `staff-auth.service.ts:93-98` passes `STAFF_AUDIENCE` and does no plane or session-origin check, and `staff-auth.guard.ts:83` then accepts it because the account really is staff. This works end to end through the BFFs, with no direct API access: sign in on the storefront with staff email + password (no TOTP), copy `sn_rt` from your own devtools, set it as the admin `sn_srt` cookie, then call `/api/staff-auth/refresh` (`apps/admin/src/app/api/staff-auth/refresh/route.ts:12-17` forwards it as `sn_srt`). The result is an `aud=admin` session that also keeps the buyer 30-day lifetime (`session.service.ts:248`) instead of 8 h. A second effect: `auth.guard.ts:37-44` lets a staff actor use every storefront route. That includes `POST identity/v1/me/deletion` (`buyer-deletion.controller.ts:21-45`), so a staff account can schedule its own anonymization. Fix: plane check in `login`/`readSession`, `actor.plane === 'marketplace'` in `AuthGuard`, and in `rotate` refuse when `session.account.plane` does not match the audience.
- **F-002 CONFIRMED.** `totp.service.ts:95-103` does `findFirst` then a plain `update` by id. There is no `usedAt: null` in the write and no count check, so two parallel logins with one recovery code both return true. Compare the atomic claims in `password-reset.service.ts:59-67` and `staff-invite.service.ts:90-98`.
- **F-009 CONFIRMED; the suggested fix is not enough.** `rate-limit.guard.ts:59-62` takes the leftmost `x-forwarded-for`. The BFFs also copy the browser's own XFF through unchanged (`apps/storefront/src/features/auth/api-bridge.ts:88-89`, `apps/admin/src/features/staff-auth/api-bridge.ts:61-62`, `cart-api-bridge.ts:135-136`, `checkout-api-bridge.ts:78-79`, `seller/.../api-bridge.ts:34-35`). So switching to `req.ip` (with `trust proxy 1`, `main.ts:51`) would still return a value the attacker controls: the rightmost entry of the forwarded string. Each BFF should send exactly one IP, taken from the edge proxy's own hop. Impact: unlimited password guessing on `auth:login` / `staff:login` (10 per 15 min per IP only, no per-account counter), and TOTP brute force on staff login.
- **F-013 CONFIRMED, and wider than stated.** `audit.controller.ts:243-300` resolves ids only for account, brand, category, product, seller, option type/value, value set, draft, variant, media, warehouse, offer, stock, KYC and import job. Rows that target `address`, `session`, `session_family`, `notification_template`, `order`, `sub_order`, `return_request`, `coupon`, `message`, `messaging_thread`, `wallet_cashout`, `dispute_case` and others show raw UUIDs. `buyer` targets do resolve, because they are account ids. `features/audit-log/components/audit-log.tsx:77-97` `TARGET_TYPES` claims to list "every targetType" but leaves out about 25 that are written today: buyer, order, sub_order, return_request, coupon, message, messaging_thread, notification_template, address, wallet_cashout, kyc_document, offer, stock, warehouse, digital_access, and others. `DOMAINS` (API `audit.controller.ts:26`, UI `:67`) covers 4 action prefixes while 21 are written (coupons, messaging, reco, buyer, returns, wallet, payment, dispute, ...). `targetHref` (`:121-160`) has no `buyer` → `/buyers/:id` link, although that page exists.
- **F-017 CONFIRMED (low impact).** `reco.service.ts:213-227` deletes the rows but leaves `reco:c:<ver>:aff:a:<accountId>` (`reco-rails.service.ts:613`, TTL 600 s at `:38`). "Deals for you" and "New in your categories" keep using the cleared views for up to 10 minutes, which goes against RC-T14 and C4 ("personal rails disappear").
- **F-019 CONFIRMED (LOW).** `admin-buyers.service.ts:136` searches all addresses by name, including soft-deleted ones. `:624-627` picks the display name from deleted addresses too, and `:637-640` includes deleted sellers. Anonymize hard-deletes addresses (`anonymize.ts:142`), so the only leak is the name from an address the buyer removed.
- **F-020 CONFIRMED.** No `ParseUUIDPipe` on `staff.controller.ts:204, 333, 352, 365, 378, 421, 435, 456`. A bad id goes to Prisma, and the `all-exceptions.filter.ts:114` default turns it into a 500. `session.service.ts:365-374` `revokeById` ignores `count`, so `revokeOwnSession` (`:453-467`) and `staff-accounts.service.ts:255-277` write `identity.staff_session_revoked` and return 204 for a session that does not exist. See ID-02 for more 500 paths.
- **F-021 CONFIRMED.** In `cart.service.ts:735-757`, when stock is 0 (`cap = 0`) and the buyer already has the line, `clampedQty = 0` is written. Revalidation never raises it again (`cart-revalidation.service.ts:145` only clamps down), so a ghost line with qty 0 stays. In `:735-743`, when `offerService.get` throws (the offer was deleted), the code falls back to 10 and creates a new line for a dead offer.
- **F-022 PARTLY.** The behavior is real (`idempotency.service.ts:58-62, 93-103`, plus the 30 s pending TTL at `:55`). But the only caller is cart add (`cart.service.ts:115`). Order placement does not use this service: it has its own Redis lock plus DB-unique `order.idempotency_key` / `checkout_session_id` (`checkout.service.ts:1971-2040`, `schema.prisma:1826-1827`) and an atomic `held → committed` reservation claim (`:2816-2856`). So the "money / order placement" impact does not apply; at worst a cart line is added twice when Redis fails.
- **F-030 CONFIRMED, with a visible effect.** `checkout.service.ts:3145` writes `input.paymentMethodRef ?? null`, but for a saved card the ref is `pmRef = savedCard.providerPmRef` (`:2570`). The invoice snapshot finds the card brand and last4 through this field (`packages/payments/src/documents/snapshot.ts:156-159, 242-249`). So invoices and credit notes for saved-card orders show "card" with no brand and no last4. Fix: write `pmRef || null`.
- **F-034 (identity part) CONFIRMED.** `staff-auth.integration.test.ts` has a sequential "recovery code works exactly once" test (`:260`) but no parallel one. No test anywhere covers a staff email on `identity/v1/auth/login` or a buyer-issued refresh token on the staff refresh (grep for `identity/v1/auth/login` finds only `app.bootstrap` and `admin-buyers` integration tests).
- **F-035 (plan/03, plan/16) PARTLY.** In plan/03:41-44, "an admin token gets 401 on storefront routes" is literally true: the audience check rejects `aud=admin`. What is false is the promise at :38-39, "never let a storefront token authenticate against the admin API", which the refresh path in F-001 breaks. In plan/16:66 the anonymized Buyer/Seller row ("Not explicitly handled") is stale, but Gemini's evidence for it is wrong: `buyer-gate.ts:6` blocks only suspended/banned. Anonymized buyers are in fact refused because the credential is deleted and `status = 'anonymized'` (`anonymize.ts:117-134`, `identity.service.ts:139-152`). Also stale: plan/16:29 and :67 say "no Seller model yet".

## Findings

### ID-01 — Erasure leaves the buyer's email and full addresses in older audit rows (MED)
- **Where:** `apps/api/src/identity/address.service.ts:99-104, 165-169, 217-220` (`after`/`before: toAddressView(...)`, which holds full name, line1/line2, phone and postal code); `identity.service.ts:91-98` (`account_registered` `after.email`) and `:140-147` (`login_failed` with `targetId = email`); `packages/payments/src/buyers/anonymize.ts:115-195` (`clearBuyerData` never touches `identity.audit_event`); `audit.controller.ts:206-208` (the search haystack includes `after->>'email'` / `before->>'email'`).
- **What is wrong:** BM-D3 says anonymize and self-serve deletion "clear personal data", and the plan/43 BM3a notes say the audit row keeps "never the old email or name". But every earlier audit row of that buyer still has their email and every address they ever saved. Staff can search the audit log for the old email and find the anonymized account.
- **Failure scenario:** A buyer deletes their account. A month later anyone with `auditlog:read` types their old email into the Audit Log search and sees `identity.address_created` rows with their full name, street, phone and zip.
- **Fix:** Have `clearBuyerData` scrub PII keys in that account's audit rows (`after`/`before` → keep ids and counts, drop email/fullName/line1/line2/phone, and set `target_id` = the anonymized email for `targetType = 'email'` rows). Alternatively, stop writing full address snapshots and log only changed field names. Owner decision needed on the legal retention basis. Record it in plan/43 and plan/16.
- **Confidence:** sure about the code; the policy needs the owner.
- **Live check:** `SELECT count(*) FROM identity.audit_event WHERE after::text ILIKE '%<old email>%' OR target_id = '<old email>' OR before::text ILIKE '%<old fullName>%';` for an account with `buyer_status = 'anonymized'`.

### ID-02 — Unvalidated list query params give 500s on staff and audit endpoints (LOW)
- **Where:** `apps/api/src/identity/staff.controller.ts:189, 321, 401, 441` use `Number(limitRaw)`, which is NaN for `?limit=abc`, and `common/pagination.ts:3` `clampLimit(NaN)` returns NaN. That becomes `LIMIT NaN` in raw SQL (`staff-accounts.service.ts:86`) or `take: NaN` (`session.service.ts:416`). Non-UUID cursors: `staff-accounts.service.ts:77` and `audit.controller.ts:133-135` (`::uuid` cast), `session.service.ts:417`. Bad dates: `audit.controller.ts:152-162` passes `new Date('x')` (Invalid Date) as a SQL param.
- **What is wrong:** Bad input becomes an `INTERNAL` 500 instead of a 422 (B4, VERIFY section 4).
- **Failure scenario:** A hand-edited or old Audit Log URL with `?from=2026-13-45` shows the generic error state, and the API logs a 500.
- **Fix:** One zod query schema per endpoint in `@shopnetic/contracts`, as `adminBuyerListQuerySchema` (`packages/contracts/src/buyers.ts:23-28`) already does.
- **Confidence:** sure.
- **Live check:** `GET /identity/v1/staff?limit=abc`, `GET /identity/v1/audit-events?cursor=nope`, `GET /identity/v1/audit-events?from=garbage` with a staff bearer → expect 500 today.

### ID-03 — Checkout `Idempotency-Key` length is not capped while the column is `varchar(128)` (LOW)
- **Where:** `apps/api/src/checkout/checkout.controller.ts:100-117` (only checks the key is non-empty); `packages/db/prisma/schema.prisma:1827`; the write happens at `checkout.service.ts:2900-2908`, inside the placement transaction, after the card holds are authorized (`:2629-2760`).
- **What is wrong:** A key over 128 characters fails only at `tx.order.create` (Prisma P2000), and that surfaces as a 500 after the Stripe holds were created. The holds then depend on the failure cleanup path to be voided.
- **Fix:** Check `1 <= len <= 128` (or a UUID shape) in the controller and return 400.
- **Confidence:** likely (I did not trace the catch/void path to its end).
- **Live check:** `POST /checkout/v1/sessions/:id/place` with a 200-character `Idempotency-Key` on a held session; check the response code and whether any `checkout_authorization` rows are left in `authorized`.

### ID-04 — A failed staff account create burns the invite (LOW)
- **Where:** `apps/api/src/identity/staff-invite.service.ts:84-117`. The invite is claimed (`acceptedAt` set) in its own write, and then the account is created in a separate transaction.
- **Failure scenario:** A buyer registers the invited email between the `findUnique` check at `:85` and `account.create` at `:101`. Or `create` fails for any other reason. The result is a P2002 500, and the invite stays `acceptedAt != null` with no account, so the link now says "already accepted" and a Super Admin has to re-invite.
- **Fix:** Do the claim inside the same `$transaction` as `account.create`, and map P2002 to `INVITE_EMAIL_TAKEN`.
- **Confidence:** sure (the race window is small).
- **Live check:** Unit/integration test: mock `account.create` to throw, then assert `staffInvite.acceptedAt` is still null.

### ID-05 — Concurrent first add of the same offer or first cart creation gives a 500 (LOW)
- **Where:** `apps/api/src/cart/cart.service.ts:205-250` (find-then-create for the cart and for the cart item; no P2002 handling, unlike `mergeCart` at `:808-813`). DB guards: `cart_item_cart_offer_uq` and `cart_active_account_uq` / `cart_active_anon_uq` (`packages/db/prisma/migrations/20261118150000_cart_context/migration.sql:108, 134-140`).
- **What is wrong:** Two tabs, or a PDP "Add" racing a reco "Add both" (different idempotency keys), for an offer not yet in the cart: one request hits P2002 and gets a 500.
- **Fix:** Catch P2002 and retry once as "existing item / existing cart" (`upsert` on `cartId_offerId` with an increment, clamped to the cap).
- **Confidence:** likely.
- **Live check:** Fire two `POST /cart/v1/items` for a new offer in parallel with different `idempotency-key` values; expect one 500.

### ID-06 — Cart and reco endpoints accept any valid JWT without loading the actor (LOW)
- **Where:** `apps/api/src/cart/cart.controller.ts:42-63` and `apps/api/src/reco/reco.controller.ts:190-199` check only the signature and audience. They skip `ActorService.forAccount` (`actor.service.ts:123-137`), which returns null for disabled, deleted, suspended/banned (non-seller) and deletion-scheduled accounts.
- **What is wrong:** plan/43 BM-D9 says a blocked buyer "loses access at once, even with a live token". For the rest of the access-token TTL (≤15 min) such an account can still change its cart, merge carts, and record reco views and searches under its account id. That includes a buyer who just scheduled deletion, whose new views are then attached to an account that is about to be anonymized. Checkout itself is blocked by `BuyerActiveGuard`.
- **Fix:** Use `AuthGuard`'s actor resolution (or a cached account-status check) in `resolveOwner` / `optionalAccount`, and treat a null actor as a guest.
- **Confidence:** sure about the code; impact is low.
- **Live check:** Suspend a buyer from admin, then immediately replay their still-valid `sn_at` on `POST /cart/v1/items` → 200 today.

### ID-07 — A staff TOTP code can be replayed inside its window (LOW)
- **Where:** `apps/api/src/identity/totp.service.ts:88-92`. `authenticator.check` is stateless and no last-used time step is stored.
- **What is wrong:** The same 6-digit code works again for the whole ±`TOTP_WINDOW_STEPS` window (about 90 s by default). A phished password + code pair can open a second session right after the victim signs in. RFC 6238 section 5.2 recommends rejecting a code that was already used.
- **Fix:** Store `lastUsedStep` on `totp_secret` and accept only a newer step (atomic `updateMany ... WHERE last_used_step < $step`).
- **Confidence:** sure.
- **Live check:** Log in to admin twice within 30 s with the same code → both succeed today.

### ID-08 — Bulk session revoke reloads the whole list (LOW, overlaps Gemini F-027)
- **Where:** `apps/admin/src/features/staff-sessions/components/session-list.tsx:84-92` (`list.refresh()` after "Log out all other devices" / "Log out all for <email>"). Single revoke patches the list locally (`:76`).
- **What is wrong:** VERIFY section 3 (no full-list reload). The result is known on the client without asking the server: keep only `isCurrent` for "others", and an empty list for "all for account".
- **Fix:** `list.setItems(prev => prev.filter(s => s.isCurrent))` or `list.setItems([])`.
- **Confidence:** sure.
- **Live check:** Network tab: click "Log out all other devices" → a second `GET .../me/sessions` fires today.

## Deferred, not flagged

- Account lockout, progressive delay and CAPTCHA (plan/16:12, open question at :40-49; the `locked` status is never set automatically).
- Step-up re-auth for sensitive staff actions (plan/03:261, deferred).
- Buyer TOTP and social sign-in (plan/16:247, not built).
- Impersonation / "view as" and four-eyes approvals (plan/06:19, deferred).
- Seller phase 3: bank verification, commission/reserve editor (plan/06:68, deferred).
- Access JWT is not checked against session revocation per request (by design, ≤15 min TTL, plan/16 Tokens; `staff-auth.service.ts:104-110`).
