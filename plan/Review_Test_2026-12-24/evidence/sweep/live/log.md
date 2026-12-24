# Live checks log (review stack, 2026-12-23)

Accounts: seeded test accounts only (admin@, service@, delivery@, buyer@, seller@ shopnetic.test). Tokens never printed.

## Results
- 10:50Z F-001 CONFIRMED. admin@ (staff plane) → `POST /identity/v1/auth/login` 200; storefront `/identity/v1/me` 200 with that token; that sn_rt sent as `sn_srt` to `POST /identity/v1/staff/auth/token/refresh` 200 → admin token; `GET /admin/v1/reco/settings` 200 (`GET /identity/v1/staff` 403 only because ADMIN lacks staff:read). Run with DEV_AUTH_RELAXED=true; strict re-run below.
- F-020 CONFIRMED. `DELETE /identity/v1/staff/me/sessions/not-a-uuid` 500; unknown UUID 204 AND writes a false `session_revoked` audit row (count 1→2).
- F-015 CONFIRMED. robots.txt: `Disallow: /account/`, `/cart/`, `/checkout/` without locale prefix.

## Review data changed by me
- identity.audit_event: +1 false `staff_session_revoked` row (F-020 probe, admin@).
- identity.session: new sessions for admin@ (buyer-plane login + staff logins), service@, delivery@, buyer@, seller@.

## Env phase E1/E2 (review apps/api/.env backed up to env-backup/api.env.orig, sha256 540cd645…)
- Note: review runs TWO api watchers (pids 1460717 [~47 min old] and 1486355 [turbo]); only one holds :4010. `node --watch` reloads on the first `.env` edit only (sed -i swaps the inode), so later reloads were triggered with `touch apps/api/src/main.ts` (mtime only, no content change).
- 10:51Z DEV_AUTH_RELAXED=false. delivery2@ enrolled TOTP (10 recovery codes). Staff login without code → 401 MFA_REQUIRED.
- F-001 CONFIRMED under strict auth: buyer-plane `/identity/v1/auth/login` as MFA-enrolled delivery2@ → 200 + sn_rt; staff refresh with it → 200 + admin token; `/identity/v1/staff/me/sessions` 200. No TOTP ever entered.
- F-002 NOT REPRODUCED live: 25 parallel logins with one recovery code → 1×200, 24×401; then 9 codes × 12 parallel → exactly 1 success each; 9 codes marked used. Code gap is real (findFirst then update, totp.service.ts:88-103) but the argon2 step spreads requests too far apart to hit the window here.
- 10:54Z DEV_RATE_LIMIT_DISABLED=false. F-009 CONFIRMED: same IP login x11 → 401×9, 429×2; next requests with `X-Forwarded-For: 203.0.113.7/8`, `198.51.100.4` → 401 (limit bypassed); `X-Forwarded-For: 192.0.2.55, 127.0.0.1` → 401 (leftmost value used).
- Restored DEV_AUTH_RELAXED=true, DEV_RATE_LIMIT_DISABLED=true.

Data changed: delivery2@ TOTP secret + 10 recovery codes created twice (first set deleted by SQL to re-enrol; current set: 9 used, 1 unused) → to clean up at the end. ~35 new staff sessions for delivery2@. Redis rl:auth:login keys for 127.0.0.1 and 4 spoofed IPs (expire in 15 min).

## Money (DB proof, read-only)
- PAY-01 + PAY-02 CONFIRMED (Gemini F-007/F-008 named the wrong case). `live/pay01-wallet-full-parcels.txt`:
  - card parcel 01a272fa… fully wallet-paid: capture row (0), 2 documents, journals wallet_spend,sale,commission,release → fine.
  - COD parcel 01a27401… fully wallet-paid, delivered 2026-12-14: 0 capture, 0 cash rows, 0 documents, journals wallet_spend,cod_sale,commission, NO release after 9 days → seller money stuck, no invoice, no tax record.

## Env phase E3/E4: loading and 500 states (browser, Chrome device 21e82912…, buyer@, seller@, admin@)
- DEV_RESPONSE_DELAY_MS=3000: storefront cart, orders, wallet, messages, downloads all show a skeleton in the final footprint → PASS (evidence/resiliency/sf-*-delay*.jpg).
- DEV_FAULT_STATUS=500 on orders, payment, messaging, digital, cart, reco, promotions, reviews, admin reco/orders/returns, seller offers/balance:
  - storefront cart ("Unable to load cart" + Try again), orders, wallet, points, downloads, PDP reviews/Q&A → friendly error + retry, page chrome kept → PASS. LOW: four different error designs (big icon page, card with icon, red inline box, small red text).
  - admin Suggestions (hide form kept, lists show "Couldn't load list" + Try again), admin Returns (red box + Try again) → PASS.
  - LV-01 MED: seller My Offers on 500 shows the EMPTY state "No offers created yet / Add Offer" under an error toast → a seller is told they have no offers (evidence/resiliency/seller-offers-500-shows-empty.jpg). Should show the error state with retry.
  - seller Balance: entries tab shows "Could not load" + Try again → PASS.
- 11:0xZ `.env` restored by writing the backup contents back; `cmp` identical; API reloaded; fault gone.
- NOT RUN: true offline (Chrome extension cannot switch DevTools offline), dark mode sweep, 390/768 px (window cannot go under 500 px).

## E2E flows (throwaway buyer in scripts/throwaway-buyer.env, chmod 600; seeded seller@, delivery@)
- Buyer sign-up → Mailpit verify mail → verify 200 → login 200. PASS.
- Buyer forgot/reset password: NOT BUILT (no API route, no storefront page; plan/41:571 lists it as not built). LV-03 MED launch gap: a buyer who forgets the password cannot get back in.
- Card checkout 1 (Shopnetic Retail skillet) with WELCOME10: discount $3.99 (10 %), shipping $4.99, tax $3.38, total $44.37 → order SN-261223-RF68TQ, 1 checkout_authorization (used), 1 authorization authorized/4437. PASS.
  - 3-D Secure test card: "Your bank did not confirm the payment", no order, no hold left. The Stripe challenge frame renders grey in the extension, so the challenge could not be completed → 3DS success path left for the owner (by hand).
  - LV-04 LOW: Stripe card form country defaults to "Bangladesh" (browser/IP) while the shipping address is US.
  - Note: "Shopnetic Retail" (buy-box winner on many PDPs) belongs to admin@shopnetic.test, a STAFF-plane account; its seller actions only work through the F-001 cross-plane path. Seed/design question for the owner.
- Card checkout 2 (seller@ / Apex Sellers sneakers, $135.30) → SN-261223-KKZH6M.
  - LV-02 MED: double-click on "Place your order" → "We are experiencing issues connecting to our payments provider. Please check your internet connection." and back to step 3; no order, no hold (DB checked). The button is not locked on the first click and the second submit shows a false network error. A single click then placed the order.
  - seller confirm 200, pack 200 (parcel P-A42D6); delivery take 200, pickup 200 → capture succeeded 13530; buyer API shows deliveryCode; deliver wrong code 422 CODE_INVALID, right code 204, replay 204 (safe); invoice 11:09:04 (~17 s after capture) + Stripe Tax sale 1031. PASS.
  - Return: preview 200 (items 12499 + tax 1031 − pickup fee 499 = 13031); create twice in parallel with one Idempotency-Key → 201 + 409 RETURN_NOT_ALLOWED (one row RT-261223-ENBB9W). LV-05 LOW: same key should replay the first 201, not 409.
  - delivery return take/collect (buyer's return code)/hand-to-seller → received; seller inspect twice in parallel → 200 + 409 INVALID_STATE; refund succeeded 13031; journals commission_reversal, refund; credit note 11:12:04. PASS.
  - Stripe Tax reversal for this refund: not written after 3+ min (recheck below). Past refunds: 3 of 8 recent succeeded refunds have no reversal row.

Data added: throwaway buyer account + address; 2 orders, 2 captures-or-holds (order 1 still authorized, not shipped), 1 return + refund 13031 (Stripe test mode), invoice + credit note, coupon WELCOME10 redemption, seller@ order activity, delivery@ parcel/return activity.
- Messaging (order chat, throwaway buyer → seller@): normal text 201; phone, spelled-out phone, "at gmail dot com", plain email, paypal.me URL, whatsapp dotted number, insta/telegram handles → 422 CONTACT_DETAILS_NOT_ALLOWED. PASS.
  - LV-06 LOW: bypasses accepted (201): "s w e e p @ g m a i l . c o m", "512 555 O147" (letter O), full-width digits "５１２５５５０１４７".
- Disputes: not_received on the undelivered order → 409 "once the parcel is delivered" (PASS). not_received on order 2 (delivered with the buyer's code AND fully refunded by return) → 201 opened. Admin adjudicate resolved_refund → 409 "Part of the parcel was refunded before" (no double refund, PASS). LV-07 LOW: opening should be refused when the parcel was delivered with the code and already refunded. Dispute withdrawn by the buyer afterwards.
- LV-08 HIGH (NEW, proven live): Stripe Tax reversal is never written for a RETURN refund. tax-record.ts:229-236 matches Stripe Tax line items by `reference === refund line orderLineId`, but the Stripe transaction lines carry the CHECKOUT line id (order 2: Stripe line ref 01a2a294-7bd1… = orders.checkout_line; order_line id 01a2a295-b8f6…). No match → `lineItems` empty → `continue` (tax-record.ts:253) → no reversal, no issue raised, the sweeper re-queues it every minute for ever. Refund 13031 (tax 1031) succeeded 11:11; still no reversal at 11:15. Past data: 3 of the last 8 succeeded refunds have no reversal row (the ones with a reversal are full refunds, scope `all`). Effect: sales tax over-reported to Stripe on every return / partial refund. Gemini did not find this.
