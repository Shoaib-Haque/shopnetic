# 15 — Realtime & Notifications

Status: Built (Batches 16a–16d, fix batches 3–7). Passed on review 2026-11-27: realtime (buyer order page, PDP stock, admin bell), in-app and email dispatch with case templates, preferences, template CMS. Review pending: Web Push in the browser, quiet hours
Related: `02-architecture.md`, `12-cart-checkout-orders.md`, `01-tech-stack.md`

Two related but distinct systems:

- **Realtime Gateway** — pushes *live UI updates* to currently-connected clients
  over WebSocket. Ephemeral. If missed, it doesn't matter (page refresh recovers).
- **Notification Service** — *durable, multi-channel* messages (in-app inbox,
  email, push, SMS) with preferences, templates, delivery tracking. If missed,
  it matters.

## 1. Realtime Gateway

### Tech
Socket.IO service (its own deployable — stateful connections, independent
scaling), **Redis adapter** for cross-pod fan-out, sticky sessions / consistent
hashing at the LB, JWT auth on connect (+ periodic re-auth), namespaces + rooms.

### Namespaces & rooms

| Namespace | Rooms | Events pushed |
|-----------|-------|---------------|
| `/buyer` | `user:{id}` (order updates go to the buyer's own room; `order:{id}` rooms were removed 2026-11-26) | order/sub-order status change, shipment tracking event, refund update, price-drop on wishlist item, new message, notification-inbox badge |
| `/seller` | `seller:{id}` (account id; a shop member has their own room and gets chat events and their own notices, `53` SD-T44, SD-T45) | new sub-order, cancellation, return request, payout sent, low-stock alert, new message, dispute update, health-score change |
| `/admin` | `staff:{id}`, `queue:{name}` | new report / moderation item, dispute assigned, queue depth, system alerts |
| `/catalog` (optional, public) | `product:{id}` | live stock "only N left", price change on an open PDP, buy-box change |

### Sign-in (as built 2026-11-26, owner decision: short socket ticket)

The browser never holds an access token. It POSTs to its app's own BFF route; the BFF trades the
HttpOnly session for a **ticket** from the API and returns `{ ticket, expiresIn, renewWithin, realtimeUrl }`.

| App | BFF route | API |
|---|---|---|
| Storefront | `POST /api/notifications/socket-token` | `POST /realtime/v1/ticket` `{ namespace: 'buyer' }` |
| Seller | `POST /api/notifications/socket-token` | `POST /realtime/v1/ticket` `{ namespace: 'seller' }` (seller accounts only, else 403) |
| Admin | `POST /api/staff-auth/socket-token` | `POST /admin/v1/realtime/ticket` |

- Ticket: RS256 from the API's JWKS, audience `realtime`, 60 s, claims `sub`, `sid`, `ns`, `queues`. Its audience makes it useless against the API, and the gateway refuses access tokens.
- A ticket opens exactly one namespace (`ns`). Admin `queues` follow permissions: `disputes` = `dispute:work`, `reports` = `report:resolve`, `payouts` = `payout:read`. `queue:subscribe` for any other queue is ignored.
- Renew: a socket must send `auth:renew` with a new ticket for the same account and namespace within `REALTIME_RENEW_SECONDS` (300). Otherwise the gateway emits `auth:expired` and closes it. Logout, a revoked session or a deactivated account can't get a new ticket, so the socket is closed within 5 minutes. A renew also drops queue rooms the new ticket no longer allows.
- Every reconnect asks for a fresh ticket (socket.io `auth` callback). Client helper: `fetchRealtimeTicket`, `ticketAuth`, `keepTicketFresh` in `@shopnetic/http-client`.
- Gateway env: `JWT_ISSUER` must equal the API's. Admin env: `REALTIME_URL` (server-only).
- `/catalog` stays public (no ticket).

### How events reach clients

```
domain outbox row (committed) ─► domain-event-processor ─► live-event-publisher ─► Redis pub/sub (shopnetic:realtime-events) ─► Realtime Gateway ─► connected sockets
```

| Outbox event | Namespace | Room | Socket event | Payload | Notes |
|---|---|---|---|---|---|
| `inventory.offer_stock_changed`, `stock.updated` | `/catalog` | `product:{productId}` | `stock.updated` | `{ productId }` | Coalesced 2 s per product+event via Redis `SET NX EX 2`, with one trailing send. Written by seller stock edits, stock returns, and every checkout hold change (reserve, commit, re-hold, session replaced, release, hold sweeper) |
| `inventory.offer_price_changed`, `offer.updated` | `/catalog` | `product:{productId}` | `price.updated` (+ `buybox.updated` when price/status changed) | `{ productId }` | Coalesced 2 s per product+event via Redis `SET NX EX 2` |
| `review.dispute_opened`, `review.dispute_responded`, `review.dispute_resolved`, `review.dispute_withdrawn` | `/admin` | `queue:disputes` | `dispute.updated` | `{ disputeId, caseNumber, status }` | Localized alert in `AdminNotificationBell` |
| `review.report_submitted` | `/admin` | `queue:reports` | `report.new` | `{ reportId, targetType }` | Localized alert in `AdminNotificationBell` |
| `payment.chargeback_opened`, `payment.reconciliation_alert` | `/admin` | `queue:disputes` | `system.alert` | `{ kind, title, targetType: 'order' }` | Published by `stripe-events` worker (`apps/workers/src/payments/stripe-events-processor.ts`); localized in `AdminNotificationBell` |
| `payment.payout_alert` | `/admin` | `queue:payouts` | `system.alert` | `{ kind, title, link: '/payments/payouts' }` | Published by the `payout-run` worker (`45`); localized in `AdminNotificationBell` |
| `return.escalated` | `/admin` | `queue:disputes` | `dispute.updated` | `{ disputeId, caseNumber, status: 'under_review' }` | Published by `live-event-publisher` (`47` RT5); localized in `AdminNotificationBell` |
| `wallet.cashout_requested` | `/admin` | `queue:wallet` | `system.alert` | `{ kind, title, link: '/payments/wallet-cashouts?target=<id>' }` | Published by `live-event-publisher` (`47` RT4); room needs `wallet:manage`; localized in `AdminNotificationBell` |
| `suborder.confirmed`, `packed`, `picked_up`, `attempt_failed`, `delivered`, `returning`, `returned`, `cancelled`, `tracking_updated` (`50` SH5b: every worked carrier scan, status `tracking`) | `/buyer` | `user:{buyerAccountId}` | `order.updated` | `{ orderNumber, subOrderId, status }` | Buyer's own room (`order:{id}` removed); `OrderDetailView` refetches debounced 1 s |

- Publish failures are logged (`warn`) and never fail or retry the outbox job so email and in-app delivery are never blocked.
- Gateway is a **pure projection** of domain events → socket emits. It holds no
  business logic and no source-of-truth state.
- Client reconciles on `connect`/`reconnect` by refetching the affected resource
  (don't trust the socket payload as authoritative for money/stock — it's a
  "go refresh this" hint + optimistic display).
- Backpressure: if a client is slow/disconnected, drop realtime events for it
  (durable path is the Notification inbox).

### Use cases beyond notifications
Live order tracking map/timeline, seller order dashboard auto-updating, admin
moderation queue live count, "someone is typing" + read receipts in messaging,
live inventory countdown on hot PDPs, flash-sale stock ticker.

### Scaling & ops
Connection count + memory per pod metrics, HPA on connections, max connections
per pod, graceful drain on deploy (clients auto-reconnect elsewhere), heartbeat/
ping timeout tuned, per-user connection cap (anti-abuse), auth failure rate alert.
Fallback: if gateway is down, UI works fine with manual refresh + polling of a
lightweight `/updates?since=` endpoint.

## 2. Notification Service (its own deployable — spiky load, slow 3rd parties)

> **Runtime dependency:** Both live gateway event fan-out (Section 1) and `QueueName.NOTIFICATION_DISPATCH` delivery (in-app, email, Web Push, SMS, quiet-hours deferral) require the `apps/workers` process to be running alongside `apps/api` and `apps/realtime`.

### Pipeline (as built, Batch 5)

```
committed outbox row
        │
        ▼
  domain-event-processor (apps/workers)
   - builds 1 NotificationDispatchJob per recipient accountId (jobId = {eventId}_{accountId})
   - seller events: the dispatch processor adds one job per shop member with the needed tick (`53` SD-T45)
   - enqueues onto QueueName.NOTIFICATION_DISPATCH (staff-only order:manage mails stay direct on mailQueue)
        │
        ▼
  notification-dispatch-processor (apps/workers)
   1. resolve event definition from NOTIFICATION_EVENT_CATALOG (audience, channels, lockedChannels)
   2. load account preferences + marketing opt-out + quiet hours
   3. locked channels (transactional email) always send; in_app/push/sms follow preference switches; marketing opt-out blocks all marketing channels
   4. quiet hours defer push & sms (all events) and marketing email via a delayed BullMQ job scheduled at quietHoursEnd in recipient timezone (never transactional email or in_app)
   5. idempotency check on (eventId, accountId, channel) in identity.notification_delivery
   6. render active template by (eventKey, channel, locale) -> 'en' -> code fallback text (deliveryCode, staff notes, `_attachDocument`, `_docWaitSince`, and `_onlyChannel` stripped)
   7. execute channel:
        ├─ in_app -> write identity.notification + publish RealtimeNotificationPush to shopnetic:notifications
        ├─ email  -> resolve optional `_attachDocument` PDF via `storage.readBuffer` (defer 60s up to 15 min on `_docWaitSince` with `_onlyChannel: 'email'` if not ready yet) -> nodemailer transporter
        ├─ push   -> web-push VAPID
        └─ sms    -> SmsProvider
   8. record delivery status ('sent' / 'deferred' / 'failed' / 'dead_letter')
```

### Principles
- **Every notification type is a registered event** with: key, default channels,
  default on/off, category (transactional vs marketing), template set, required
  data schema. New feature ⇒ register its notification types (checklist item).
- **Transactional vs marketing** strictly separated: marketing respects
  unsubscribe + consent; transactional (order updates, security) always sent
  (still preference-tunable within limits).
- **Idempotency**: `(event_id, recipient, channel)` unique → no duplicate sends
  on event redelivery.
- **Templates**: versioned, stored in DB, editable by Admin (CMS), MJML/
  Handlebars, previewable, test-send, locale fallback chain. Every case with distinct wording has its own case `eventKey` holding real sentences (variables carry only data: `orderNumber`, `sellerName`, `itemsText`, `shipByDate`, `amountFormatted`, `attemptNo`, `caseNumber`, `buyerLink`, `sellerLink`), while preferences remain grouped under the parent event key:
  - `seller.order_new.{auto_accepted,manual,auto_accepted_no_date,manual_no_date}`
  - `buyer.order_confirmed.{card,cod,carrier}` (`carrier`: `50` SH4b, charged at the label)
  - `buyer.parcel_picked_up.{card,cod,carrier}` (`carrier`: tracking on the order page, no driver or code)
  - `buyer.attempt_failed.{nobody_home_retry,nobody_home_card,nobody_home_cod,wrong_address_card,wrong_address_cod,refused_card,refused_cod,unsafe_card,unsafe_cod,damaged_card,damaged_cod,other_card,other_cod}`
  - `seller.parcel_returning.{stopped,undeliverable}`
  - `seller.carrier_no_scan` (bell + email, 3 days packed without scan) & `seller.carrier_problem` (bell only, carrier `FAILURE` scan) (`50` SH5b)
  - `buyer.parcel_stopped.{card,cod}`
  - `buyer.order_cancelled.{by_buyer_card,by_buyer_cash,by_seller_card,by_seller_cash,by_support_card,by_support_cash}`
  - `seller.order_cancelled.{by_buyer,by_support}[_{changed_mind,buyer_request,wrong_price,cannot_fulfil,out_of_stock,damaged,late,hold_expired,capture_failed}]`
  - `buyer.payment_declined.{retry,final}` & `seller.payment_declined.{retry,final}`
  - `seller.ship_by_reminder.{due,overdue,due_no_date,overdue_no_date}`
  - `buyer.return_pickup_failed.{retry,cancelled}` & `buyer.return_inspected.{accepted,partly_rejected,rejected}`
  - Single-case keys: `buyer.parcel_delivered`, `buyer.payment_refunded`, `buyer.payment_refund_failed`, `buyer.return_approved`, `buyer.return_picked_up`, `seller.hold_expiring`, `seller.escrow_released`, `seller.dispute_opened`, `seller.return_coming`, `seller.return_arrived`, `seller.return_inspect_reminder`, `seller.payout_sent`, `seller.bank_payout_failed` (`45` P2), `seller.payout_held`, `seller.payout_hold_released`, `seller.payout_reserve_changed`, `seller.payout_outside_recorded` (`45` P3, from the seller outbox event `seller.payout_changed`; payload carries `payoutId` / amount instead of the order fields, which are optional since then).
- **Quiet hours / timezone**: defer non-urgent notifications; batch into digests.
- **Localization**: render in recipient's locale; `Intl` formatting; RTL-safe.

### Channels

| Channel | Use | Notes |
|---------|-----|-------|
| In-app inbox | Everything | Durable, `notification` table, read/unread, deep links, realtime badge |
| Email | Order lifecycle, security, receipts, digests, marketing | DKIM/SPF/DMARC, dedicated sending domain, bounce/complaint webhooks, suppression list |
| Web push / mobile push | Buyer: `buyer.parcel_picked_up`, `buyer.parcel_delivered`, `buyer.payment_refunded`; Seller: `seller.order_new`, `seller.order_cancelled`, `seller.dispute_opened` | VAPID public key served via `GET /notifications/v1/push/public-key` (`VAPID_PUBLIC_KEY` in `apps/api`; private key in `apps/workers` only). Client registers `/sw.js` only on user opt-in, validates 65B `p256dh` + 16B `auth` base64url keys over `https://`, revokes active endpoint on account takeover and on sign-out. `web-push` sends `{ title, body, url }` with `TTL: 86400`, `urgency: 'normal'`, auto-revoking on `404`/`410`; `sw.js` opens same-origin URLs only. |
| SMS | OTP, delivery notifications only (cost) | Regional provider, opt-in, STOP handling |

### Preferences model
`notification_pref(account_id, event_key, channel, enabled)`; UI grouped by
category; sensible defaults seeded; "turn off all marketing" master switch;
per-channel verified contact required (verified email, confirmed push token).

### Reliability & abuse
Retry with exponential backoff + jitter; DLQ + alert on depth; provider
failover (secondary email provider); rate-limit per recipient per event;
circuit breaker on provider outage (queue, don't drop); monitor delivery rate,
bounce rate, complaint rate, time-to-deliver.

### Tries and outdated messages (RV-52, 2026-12-29)

- An email or push is tried 11 times over about 8.5 hours (`SEND_RETRY`), then the log says "message not sent, no more
  tries" with ids only, never the address or text. A refusal for good (unknown address) is not tried again.
- A part that was already sent is not sent again. Only a crash between sending and marking can still send twice.
- Dropped when late: password reset links (their own life), the ship-by reminder (next UTC day), the return inspection
  reminder (4 hours). The bell row is always made.
- New texts `seller.ship_by_reminder.due_many` and `seller.ship_by_reminder.overdue_many`: an existing database needs the
  notification seed, else a plain text is used.

## 3. Notification catalog (starter — expand per feature)

| Event key | Recipients | Default channels |
|-----------|-----------|------------------|
| `auth.otp` / `auth.password_reset` / `auth.new_device` | account | email/sms (otp), email |
| `order.placed` / `order.payment_confirmed` | buyer | in-app, email |
| `order.hold_released` (`55`) | buyer, seller | buyer: email; seller: the normal "new order" notice |
| `suborder.confirmed/packed/shipped/out_for_delivery/delivered` | buyer | in-app, push, email(shipped+delivered) |
| `suborder.cancelled` / `refund.issued` | buyer | in-app, email |
| `return.requested/approved/denied/completed` | buyer + seller | in-app, email |
| `suborder.new` | seller | in-app, push, email |
| `payout.sent` / `payout.failed` | seller | in-app, email |
| `inventory.low_stock` | seller | in-app (digest), email (digest) |
| `listing.moderation_result` | seller | in-app, email |
| `seller.proposal_approved`, `seller.proposal_refused` (staff decided on a proposed product) | the shop that proposed it, and members with the catalog area | in-app |
| `seller.question_new` (see `35`) | every approved shop with an offer on the product, and members with the messages area | in-app |
| `buyer.question_answered` (see `35`) | the buyer who asked | in-app |
| `seller.health_threshold` / `seller.suspended` | seller | in-app, email |
| `message.new` | counterparty | in-app, push, email (if unread after N min) |
| `dispute.opened/updated/resolved` | involved parties | in-app, email |
| `report.new` / `queue.sla_breach` | staff | in-app, realtime, email (breach) |
| `price_drop` / `back_in_stock` | subscribed buyers | in-app, push, email (opt-in, marketing rules) |
| `seller.campaign_update` (invited, approved, rejected, removed, started, sold_out, cancelled, expired) | seller | in-app only |
| `campaign.applications_waiting` (daily, admin queue `campaigns`, needs `campaign:manage`) | staff | in-app |
| `campaign.budget_warning` (80 %), `campaign.budget_used_up` (once per budget amount, admin queue `campaigns`) | staff | in-app |
| `buyer.campaign_started` | buyer | in-app, push (`pushExpiresAt` TTL cap/drop) |
| `campaign.*` | buyers | email/push (marketing consent only) |

## 4. Testing focus
Fan-out correctness (multi-seller order → right sellers), preference honored,
dedupe on redelivery, digest batching, template render with missing data,
provider failure → retry → DLQ, quiet-hours deferral, unsubscribe respected,
realtime reconnect reconciliation.

## 5. UI Tests Specification
1. **Realtime Bells & Live Sync:** Admin Topbar `AdminNotificationBell` connects to `/admin`, increments unread badge on live `dispute.updated` / `report.new`, displays localized alert text in popover (20-item cap), and clears alerts. A new product report shows "New fraud report" with "Product report" under it (the title is never repeated).
2. **Live Stock/Price on Open PDP:** Storefront PDP `CatalogRealtimeSync` receives server-passed `realtimeUrl`, subscribes to `/catalog` `product:{id}`, and debounces `router.refresh()` to once per `2s` on `stock.updated`, `price.updated`, or `buybox.updated`. A buyer reaching checkout hold, cancelling checkout, or a declined card each refresh an open PDP of that product within about 2 s.
3. **Live Buyer Order Status:** Storefront `OrderDetailView` subscribes to `/buyer` via ticket helper, refetches order data (1s debounce, preserving loading/error/409/offline handling) on matching `order.updated`, and ignores other `orderNumber` events.
4. **Buyer & Seller Notification Preferences & Web Push:** `/account/notifications` (Storefront, `audience=buyer`) and `/settings/notifications` (Seller, `audience=seller`) render only the signed-in audience's `event_key × channel` switches with localized event labels, show push switches only on the 6 push events, show transactional email switches locked on (`Always on` / disabled), quiet-hours start/end + timezone inputs, marketing master opt-out switch, and real Web Push enable/deny/disable controls (with browser hint when disabled/denied/unsupported, live OS notification receipt, and same-origin `notificationclick` navigation).
5. **Admin Notification Template CMS:** `/x7f2k9t3m1qp/notifications/templates` lists active templates, saves a new version (v2+) with localized state patching (which immediately takes effect in `notification-dispatch` emails), handles concurrent save `409 CONFLICT` by reloading the newest version with a localized notice, renders live preview, and dispatches test email strictly to the signed-in staff member's own email (no `recipientEmail` input, 10/hr per-staff rate limit, audited as `notification_template.test_sent`).
6. **Bell texts:** Every buyer and seller notice has a sentence, never only an order number. A return notice opens the return (buyer `/account/returns/<number>`, seller `/returns?return=<number>`); older rows show the new text too.
7. **Loading, Error & Network Resiliency:** All views verify pulsing skeleton loading under `2500ms` delay, localized retry card on HTTP `500`, distinct offline guidance under DevTools offline throttling, and `0px` horizontal overflow at `390px`, `768px`, and `1440px`.

---

## Changelog

- 2026-12-29 — Section 1: a socket ticket is refused (401) when the session was signed out; signing out a device ends its whole session family, an unknown session id gives 404 (RV-25, 34).
- 2026-12-29 — Section 3: bell notices for product questions and answers.
- 2026-12-29 — Section 2: messages are tried for about 8.5 hours, outdated ones are dropped (RV-52).
- 2026-12-21 — Bell texts (Claude, passed on review, commit c420ac9b): 21 notice types (9 seller, 12 buyer: returns, replacement, carrier, dispute, stopped parcel) showed only the order number; each has a text now, and return notices open the return page. The stored row has no sub-case (accepted or rejected), so the text is neutral and the page shows the result. A test in each app goes through every notice type.
- 2026-12-15 — `plan/49` CM2b: seller notice `sold_out`, admin bells `campaign.budget_warning` and `campaign.budget_used_up`; `campaign.offer_price_changed` sends `price.updated` and `buybox.updated`. An open product page drops its cached product data before a live refresh. Review pending.
- 2026-12-15 — `plan/49` CM1: added `seller.campaign_update` (in-app only) and the admin queue `campaigns` with the daily bell `campaign.applications_waiting`. Review pending.
- 2026-12-14 — `plan/47` RT5: added `buyer.replacement_sent` (case `.unavailable`), `buyer.return_sending_back`, `buyer.return_escalation_decided.{refund,uphold}`, `seller.return_escalated`, `seller.return_escalation_decided.{refund,uphold}` (transactional, email locked, in-app + email); `buyer.return_inspected.{rejected,partly_rejected}` carry `escalationDeadline` (seeded emails rewritten if unedited); admin bell on `return.escalated` in `queue:disputes`. Review pending.
- 2026-12-11 — `plan/47` RT2: added `buyer.return_picked_up`, `buyer.return_pickup_failed.{retry,cancelled}`, `seller.return_arrived`, `seller.return_inspect_reminder`, `buyer.return_inspected.{accepted,partly_rejected,rejected}`. Review pending.

- 2026-12-11 — `plan/47` RT1: added `buyer.return_approved` and `seller.return_coming` (in-app + email, dispatched on `DomainEvent.RETURN_REQUESTED`). Review pending.

- 2026-12-09 — `plan/46` INV2b: `notification-dispatch-processor` attaches invoice/credit note PDFs (`_attachDocument`) to buyer transactional emails via `storage.readBuffer`, defers 60 s up to 15 min (`_docWaitSince`, `_onlyChannel: 'email'`) when the PDF is not ready, and strips document metadata from in-app/push/bell payloads.
- 2026-12-07 — Seller events `seller.payout_held` and `seller.payout_reserve_changed` (bell + locked email), `seller.payout_hold_released` and `seller.payout_outside_recorded` (bell + email); admin room `queue:payouts` (`payout:read`) for payout bells, which moved there from `queue:disputes` (`45` P3).
- 2026-12-07 — Seller events `seller.payout_sent` (bell + email) and `seller.bank_payout_failed` (bell + locked email) for payouts (`45` P2). `notificationPayloadSchema.orderId` / `orderNumber` are optional; payout items open `/balance`. Admin bell kind `payment.payout_alert`.
- 2026-11-27 — Status header updated after the review-stack run: what passed and what is still review pending.
- 2026-11-27 — Verification leftovers (Claude): every checkout hold release (re-hold, replaced session, decline/abandon release) writes `stock.updated`, and the decline/abandon release now runs in one transaction; the seed retires every active template whose event key the code does not send (old Phase-16 keys, split parent keys, `price_drop`), admin versions of sent keys stay; the admin bell shows a report's target type ("Product report") as the second line instead of repeating the title; storefront preferences subtitle no longer mentions a marketing opt-out. Status: Built, review pending.
- 2026-11-27 — MED-6 (split notification templates per case): replaced sentence-carrying template variables (`attemptSubject`, `whyReason`, `nextStepText`, `cancelIntro`, `moneyText`, `reminderSubject`, `reminderIntro`, `returningReasonText`, `declinedIntro`, etc.) with case-specific `eventKey`s holding real editable sentences; `buildOrderDispatchJobs` selects the case key, `notification-dispatch-processor` resolves preferences/in-app type via `parentEventKey()`, `seedDemoNotifications` seeds v1 from `@shopnetic/contracts` `DEFAULT_NOTIFICATION_TEMPLATES`, and Admin CMS groups case keys under their parent event with short case labels. Status: Built, review pending.

- 2026-11-27 — Batch 7 (verification leftovers): `testSendTemplate` sends strictly to the signed-in staff member's own email (`recipientEmail` removed from contract/UI), rate-limited to 10/hr per staff member (`keyBy: 'actor'`), and audited (`notification_template.test_sent`); `upsertTemplate` protected by partial unique index `notification_template_one_active_idx` (`WHERE is_active = true`, migration `20261130120000_batch7_indexes_and_template_unique`) returning `409 CONFLICT` on concurrent race with Admin UI reload; `NotificationsService.list` uses `safeParse` and skips+logs malformed rows without 500ing. Status: Built, review pending.

- 2026-11-27 — Batch 6 (real Web Push for buyers and sellers): `GET /notifications/v1/push/public-key` (`VAPID_PUBLIC_KEY` in `apps/api`), strict `pushSubscriptionInputSchema` (https, 65B `p256dh`, 16B `auth`), active endpoint takeover revocation + logging, sign-out browser + BFF push unsubscribe, shared `@shopnetic/http-client` Web Push helper + `apps/storefront/public/sw.js` & `apps/seller/public/sw.js` (same-origin click guard), `web-push` dispatch with `TTL: 86400` / `urgency: 'normal'` / `{ title, body, url }`, and push channel restricted to the 6 buyer/seller events (including `seller.dispute_opened`). Status: Built, review pending.

- 2026-11-27 — Batch 5 (notifications routed through `QueueName.NOTIFICATION_DISPATCH`): `NOTIFICATION_EVENT_CATALOG` trimmed to real emitted events with `audience`, `channels`, `lockedChannels` (transactional email), and `labelKey` (i18n in apps); Storefront/Seller preference APIs & UIs filter by audience and lock transactional email on; `domain-event-processor` enqueues per-recipient `NotificationDispatchJob`s via `buildOrderDispatchJobs`; `notification-dispatch-processor` enforces locked transactional email, preference switches, marketing opt-out, quiet-hours delayed BullMQ deferral (`push`/`sms`/marketing `email` at `quietHoursEnd`), DB template resolution with code fallback, `in_app` DB + bell push, `(eventId, accountId, channel)` idempotency, and strips `deliveryCode`/staff notes; v1 templates seeded from `order-notices.ts`. Status: Built, review pending.

- 2026-11-26 — Socket sign-in changed to short tickets (Claude, verification fix batch 3): the BFF socket-token routes returned the access token to page JavaScript (staff included). Now a 60 s `realtime` ticket per namespace, admin queue rooms by permission, renew within 5 minutes or the socket is closed. `AuthGuard` now records the session id like `StaffAuthGuard`. `order:{id}` rooms and their API ownership call removed (no client used them).
- 2026-12-11 — `plan/47` RT3: added `buyer.return_refunded` (transactional, email locked, in-app + email with the credit note attached), sent on `PAYMENT_REFUNDED` events that carry a `returnId`. Review pending.
- 2026-12-14 — `plan/47` RT4: `buyer.wallet_cashout_paid` and `buyer.wallet_cashout_cancelled` (in-app + locked email, no push); `buyer.payment_refunded` and `buyer.return_refunded` gain case keys `.wallet` and `.split` (refund wording by where the money went); admin room `queue:wallet` (`wallet:manage`) gets `system.alert` kind `wallet.cashout_requested` with link `/payments/wallet-cashouts?target=<id>`. Review pending.
- 2026-12-25 — `plan/53` SD6: seller notices also reach shop members with the needed tick (own preferences, checked again at send time); notification list, unread count and mark-all-read take an optional `audience` (`buyer` / `seller`), so each app shows only its own. Review pending.
