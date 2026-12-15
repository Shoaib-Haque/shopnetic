# 48 — Buyer↔seller messaging

Status: SHIPPED 2026-12-15 (MS0–MS4 built, fixed and passed on review). Owner decisions taken 2026-12-11; Claude's proposals in section 1 accepted 2026-12-15. MS0–MS3 built by agy, MS4 started by agy and finished by Claude.
Phase: `21` Phase 2b #2 (owner order 2026-12-11; after returns `47`).
Related: `04-features-buyer.md` (messaging & support), `05-features-seller.md` (reply to buyer messages), `06-features-admin.md` (messaging oversight, reports queue), `15-realtime-and-notifications.md` (gateway, tickets, bell), `16-security.md` (message channel abuse, IDOR), `35-reviews-qa-disputes.md` (Q&A, reports queue, review screening), `43-buyer-and-seller-management.md` (anonymize, suspend), `47-returns.md` (return lines in order threads).

Shorthand in this file: **MS-D** = owner decision, **MS-P** = Claude's proposal accepted by the owner, **MS-T** = technical decision taken by Claude, **MS0…MS4** = build batches. **Thread** = one conversation between one buyer and one seller. **Pre-sale thread** = started from a product or shop page, no order. **Order thread** = tied to one parcel (sub-order). **Contact detail** = phone number, email address, link / web address, or social / chat handle (WhatsApp, Telegram, Instagram …).

## 0. Owner decisions (2026-12-11)

Asked with what Amazon and Daraz do: Amazon lets sellers message buyers only about an order, blocks links and contact details, and counts reply time in seller metrics; Daraz has pre-sale chat from the product page and shows a seller's chat response rate.

| # | Decision |
| --- | --- |
| MS-D1 | **Buyers start threads from the product page, the shop page, and an order parcel.** Private pre-sale chat (like Daraz) plus one thread per parcel. Public product Q&A (`35`) stays as it is. |
| MS-D2 | **Sellers can start a thread only about an order** (the parcel's thread). No messages to buyers who never ordered from them, no marketing. |
| MS-D3 | **A message with a contact detail is not sent.** The sender sees "Sharing contact details or links is not allowed." Repeated tries are flagged for staff. |
| MS-D4 | **Staff read access: reported threads, plus audited investigation.** Service Admins see threads that were reported. Admins with an investigation permission can open any thread; each open needs a reason and is audited. The terms tell users this. |
| MS-D5 | **Attachments: images (JPG, PNG, WebP, GIF) and PDF**, up to 5 files of 10 MB each per message. Images are checked like review photos; PDFs are downloaded, never shown inline. |
| MS-D6 | **Threads are kept 6 months after the last message**, then deleted with their attachments. |
| MS-D7 | **Bell only.** New messages show in the app (live, with an unread count and the bell); **no emails** for messages. |
| MS-D8 | **Seller reply speed is tracked and shown.** "Usually replies within X hours" on the shop and product page; the seller gets a reminder when a buyer message is unanswered for 24 hours. Penalties come later with seller depth (`21` #7). |
| MS-D9 | **No staff in the chat. Users report a message**; staff act from the reports queue (`35`): warn, lock the thread, or restrict the account's messaging. |
| MS-D10 | **Sellers can block a buyer from pre-sale chat only.** Order threads can never be blocked. Buyers can mute a thread. |
| MS-D11 | **"Seen" receipts and "typing…"** through the realtime gateway (`15`). |
| MS-D12 | **Returns post into the order thread.** Each return (`47`) adds a system line ("Return RT-… requested: Damaged") to that parcel's thread, and the return page links to the thread. |

## 1. Claude's proposals (MS-P, accepted by the owner 2026-12-15)

| # | Proposal | Why |
| --- | --- | --- |
| MS-P1 | **One pre-sale thread per buyer + seller** (not per product). Each new start from a product adds a product card message ("About: Classic Cotton Tee") to the same thread. When the buyer orders, the order gets its own thread. | Sellers see one conversation per buyer instead of many small ones. |
| MS-P2 | **Kept longer while something is open:** a thread is not deleted while it has an open report, an open return, an open dispute on its parcel, or the parcel is not yet past its return window (`RETURN_WINDOW_DAYS`, default 14, counted from delivery); the 6 months count from the later of the last message and that close. | Staff need the text to decide a report or dispute. |
| MS-P3 | **Messages cannot be edited or deleted** by users (evidence for reports). A buyer anonymize (`43`) replaces the buyer's name with "Former customer" and removes their attachments; the text stays for the seller until the 6 months pass. | Same rule as reviews and invoices: the other side's record stays. |
| MS-P4 | **Limits:** message up to 2,000 characters; 20 messages per minute per sender; a buyer can start at most 10 new pre-sale threads per day; attachments only in messages that also pass the contact check (text in images is not scanned). | Spam and abuse control from `16`. |
| MS-P5 | **Names shown:** the seller sees the buyer's first name + last initial in pre-sale threads, and the order's shipping name in order threads (they already see it on the order). The buyer sees the shop name. | No new personal data exposed. |
| MS-P6 | **Reply speed** = median time to the seller's first reply on buyer-started conversations in the last 30 days, shown only with 5 or more such conversations; buckets "within 1 hour", "within a few hours" (up to 6 hours), "within a day", "in more than a day". A buyer turn still unanswered after 24 hours counts at its age at run time, capped at 7 days. | A single slow reply should not label a new seller. |
| MS-P7 | **Saved replies for sellers** (up to 20 short texts they insert with one click). | `05` asks for canned responses; small. |
| MS-P8 | **Contact check also catches spelled-out tricks** (e.g. "zero three zero zero…", "at gmail dot com", "wa.me") using one shared screening function with reviews and Q&A, extracted to a shared module (2nd use, CODING-RULES reuse rule). | Same rules in every place users write text. |
| MS-P9 | **Staff "restrict messaging" options:** 7 days, 30 days, or until lifted, with a reason; the user sees "You can't send messages right now" and can still read. | Matches `06` soft enforcement. |

## 2. Where we start (built before this phase)

- **Realtime gateway** (`apps/realtime`, `15`): namespaces `/buyer` (room `user:{id}`), `/seller` (room `seller:{id}`), `/admin`, `/catalog` (public PDP stock and price); 60 s tickets via each app's BFF. It mostly projects outbox events; the only client events today are `auth:renew` (all), `queue:subscribe` / `queue:unsubscribe` (`/admin`) and `product:subscribe` (`/catalog`). Typing (MS-T12) adds one more on the same pattern.
- **Notifications** (`15`): `notification-dispatch` with in-app channel, bell in storefront, seller and admin; per-event preferences.
- **Screening** (`apps/api/src/reviews/review-screening.ts`): URL, email, phone and prohibited-word checks used by reviews and Q&A.
- **Uploads** (`apps/api/src/storage`): signed upload URLs, sharp re-encode for images, private bucket, signed views.
- **Reports queue** (`35`): `review.misinformation_report` with enum `ReportTargetType` (`product`, `seller`, `review` today; contracts `reportTargetTypeSchema`); admin Reports tab in Disputes.
- **Disputes** have their own `dispute_message` table; it stays separate.
- **Returns** (`47`) are built before this phase; messaging adds only the link (MS-D12).

## 3. Worked example

Buyer Sara asks Apex from the tee's product page: "Does the M fit a 40 inch chest?" → pre-sale thread created, product card + message; Apex sees it live in Messages with an unread badge; bell entry once. Apex replies in 40 minutes ("Yes, see the size chart") → first-reply time stored. Sara types "call me on 0300 1234567" → not sent, message under the box. Sara orders → the parcel gets an order thread; Apex writes "Black M is out, OK to send Navy?" there. After delivery Sara starts a return (`47`) → system line "Return RT-261215-ABC123 requested: Wrong item" in the order thread. 6 months after the last message and after the return closed, both threads are deleted.

## 4. Technical design (MS-T, taken by Claude)

### 4.1 Data (MS-T1 – MS-T5), new schema `messaging`, expand-only

- **MS-T1** `messaging.thread`: id, kind (`pre_sale` / `order`), buyer_account_id, seller_id, sub_order_id (unique when kind = order; any parcel status, a replacement parcel resolves to the original parcel), last_message_at, buyer_last_read_message_id, seller_last_read_message_id, buyer_muted, locked_at / locked_reason, keep_until (computed by MS-P2), created_at, updated_at. Unique (buyer, seller) for `pre_sale`.
- **MS-T2** `messaging.message`: id (uuid v7, ordered), thread_id, sender_kind (`buyer` / `seller` / `system`), sender_account_id, body (≤ 2,000), product_id (product card), return_id (system line), created_at. Index (thread_id, id).
- **MS-T3** `messaging.attachment`: message_id, storage_key, mime, bytes, width, height, original_name (sanitised).
- **MS-T4** `messaging.block` (seller_id, buyer_account_id, created_by), `messaging.restriction` (account_id, until, reason, created_by), `messaging.saved_reply` (seller_id, text ≤ 500, position), `messaging.blocked_attempt` (account_id, thread_id, reason, created_at — counts for MS-D3 flagging, no text stored).
- **MS-T5** Reply speed: `messaging.reply_stat` (thread_id, buyer_message_at, seller_reply_at) written when the seller first answers a buyer turn; nightly job computes `seller.reply_bucket` (MS-P6).

#### MS0 as built

- Migrations `20270101100000_messaging_ms0_schema` (`messaging` schema with `thread`, `message`, `attachment`, `block`, `restriction`, `saved_reply`, `blocked_attempt`, `reply_stat` and partial unique / check constraints), `20270101100100_messaging_ms0_seller_reply_bucket` (`seller.seller.reply_bucket`, `reply_bucket_at`), and `20270101100200_messaging_ms0_report_target_message` (`review.ReportTargetType` `message`).
- Shared screening `screenUserText` in `apps/api/src/common/text-screening.ts` (called by `reviews.service.ts`, `qa.service.ts`, and `review-screening.ts`).
- Upload purpose `message` (`StorageService.createMessageAttachmentUploadUrl` + `validateAndProcessMessageAttachment` in `apps/api/src/storage/message-attachment.ts` + `StorageController` `messages/` branch).
- Permissions in `@shopnetic/auth` (`message:send`, `seller:messages:reply`, `message:moderate`, `message:investigate`), contracts in `packages/contracts/src/messaging.ts` + `error-codes.ts`, and event payloads in `@shopnetic/events` (`messaging.message_sent`, `messaging.thread_read`).

#### MS1 as built

- `apps/api/src/messaging/`: `MessagingModule`, `MessagingService`, `BuyerMessagingController` (`/messaging/v1`), `SellerMessagingController` (`/seller/v1/messaging`). Order threads (buyer + seller start, replacement parcel resolves to original parcel's thread), MS-T7 send checks in strict order (membership 404 → restriction 403 → lock 409 → block 409 → 20/min rate limit 429 → length 422 → `screenUserText` context `'message'` 422 + `blocked_attempt` + 1 open `misinformation_report` at 3 in 24 h → attachments), forward-only read state, `reply_stat` turns, signed short-lived attachment views (PDF download, images inline), seller saved replies CRUD + reorder (max 20, `expectedUpdatedAt` 409 guard).
- `apps/api/src/orders/returns.service.ts`: `getBuyerReturn` resolves `messageThreadId` for the parcel (or original parcel for replacements).
- `apps/storefront/`: BFF routes under `/api/messaging/threads/**`, `/[locale]/account/messages` (`MessagesView` with 390 px split layout, attachment upload, 15 s/60 s visibility-aware polling, error/offline draft preservation, double-click block), "Messages" link with unread badge in `AccountMenu`, "Message seller" button on order parcels, and conversation link on `ReturnDetailView`.
- `apps/seller/`: `/[locale]/messages` (`SellerMessagesView` with All/Unread/Orders tabs, order#/buyer search, saved replies panel, 15 s/60 s polling), "Messages" nav item with unread badge in `SellerShell`, and "Message buyer" button on `OrderDetailView`.

#### MS2 as built

- `packages/contracts/src/`: `messaging.ts` adds `blockedBySeller` on `threadListItemSchema`, `'pre_sale'` on `sellerThreadTabSchema`, and `blockedBuyerItemSchema` / `blockedBuyerListSchema`; `storefront.ts` adds `sellerReplyBucket` on `storefrontProductOfferSchema` and `replyBucket` on `storefrontSellerProfileSchema`; `seller.ts` adds `replyBucket` on `sellerSchema`.
- `apps/api/src/messaging/messaging.service.ts` + controllers: pre-sale thread creation (`POST /messaging/v1/threads` with `{ sellerId, productId? }`, active seller & active product offer check → 404, seller start → 403 `SELLER_CANNOT_START`, block check → 409 `BLOCKED`, 10/UTC-day new pre-sale thread limit → 429 `PRE_SALE_LIMIT`, product card de-dup against most recent message on that thread), pre-sale buyer name (`First Name + Last Initial` from `Address.fullName`, fallback `'Customer'`), seller pre-sale block/unblock (`GET / POST / DELETE /seller/v1/messaging/blocks`, order threads never blocked), and `tab=pre_sale` filter. `StorefrontService` & `SellerService` expose `sellerReplyBucket` / `replyBucket`.
- `apps/workers/src/messaging/reply-stats.ts`, `src/scripts/messaging-reply-stats.ts`, `src/main.ts`, `package.json`: nightly `messaging-reply-stats` BullMQ queue & scheduler (`15 2 * * *`), `computeReplyBucket` (`>= 5` turns in last 30 days, unanswered `> 24 h` capped at 7 days, `<= 1 h` / `<= 6 h` / `<= 24 h` / `> 24 h`), and `pnpm --filter @shopnetic/workers messaging:reply-stats` CLI.
- `apps/storefront/`: `MessageSellerButton` (`catalog.messaging` translations, guest redirect to `/${locale}/login?next=...`, PDP buy box, other offers list, and `ShopHeader` with reply-bucket copy), `MessagesView` product card + `PRE_SALE_LIMIT` + `thread-blocked-banner`.
- `apps/seller/`: `SellerMessagesView` `Pre-sale` tab, product card, Block/Unblock buyer button on pre-sale threads, `BlockedBuyersPanel` in `/[locale]/settings/shop`, and reply-speed card in `DashboardView`.

#### MS3 as built

- `packages/db/`: expand-only migration `20270102100000_messaging_ms3_reply_stat_reminder_sent` adding `reminder_sent_at TIMESTAMPTZ(6)` to `messaging.reply_stat`.
- `packages/contracts/src/notifications.ts`: added `message.new` / `message.read` to `realtimeGatewayEventSchema` (`/buyer`, `/seller`), added `buyer.message_new`, `seller.message_new`, `seller.message_unanswered` to `NOTIFICATION_TYPES`, `NOTIFICATION_EVENT_CATALOG` (`channels: ['in_app']` only), `DEFAULT_NOTIFICATION_TEMPLATES` (`in_app` only), and `threadId`/`messageId` to `notificationPayloadSchema`.
- `apps/api/src/messaging/messaging.service.ts`: `sendMessage` writes `DomainEvent.MESSAGING_MESSAGE_SENT` and `markThreadRead` writes `DomainEvent.MESSAGING_THREAD_READ` to `identity.outbox` in the same transaction (IDs and side only, never message text); `listMessages` refreshes Redis set `messaging:thread:{id}:members` (`TTL 3600`); `toThreadListItem` includes `otherPartyLastReadMessageId`.
- `apps/realtime/src/server.ts`: accepts `thread:typing { threadId }` on `/buyer` and `/seller`, checks `messaging:thread:{id}:members` in Redis, throttles to 1 per 3 s per socket per thread, and relays `message.typing { threadId }` to the other side's room (silently ignoring non-members and expired sets).
- `apps/workers/`: `live-event-publisher.ts` projects `messaging.message_sent` / `messaging.thread_read` as `message.new` / `message.read` (IDs only); `messaging-dispatch.ts` skips muted threads and already-read messages; `notification-dispatch-processor.ts` coalesces unread `buyer.message_new` / `seller.message_new` bell rows per `threadId`; `messaging/unanswered.ts` + `scripts/messaging-unanswered.ts` (`messaging:unanswered`) runs hourly (`5 * * * *`) for unanswered turns `>= 24 h`.
- `apps/storefront/` & `apps/seller/`: `MessagesView` & `SellerMessagesView` connect to `/buyer` & `/seller` sockets, stop 15 s/60 s polling on connect and resume on disconnect, render `"typing…"` (5 s timeout) and `"Seen"` under the sender's last message when `otherPartyLastReadMessageId >= lastMine.id`, and deduplicate messages by `id`; `BuyerNotificationBell`, `SellerNotificationBell`, `AccountMenu`, and `SellerShell` update unread badges live and support the new in-app notification types.

#### MS4 as built

- **Reports (MS-T10):** buyers and sellers report a received message with one of two reasons, `offensive` or `scam` (contact-detail attempts are flagged by the system, not chosen). Reporting the same message twice keeps one open report. Staff see message reports in Disputes & Reports with "Open conversation", "Warn sender", "Lock conversation", "Restrict sender" (7 days / 30 days / until lifted) and Dismiss; an action that does not fit is refused (422) and a report someone else already resolved gives 409. The note of a warning is shown to the warned person; other notes are only for staff. A contact-attempts report has no message of its own: it opens the thread of that account's latest blocked attempt.
- **Staff access (MS-T9):** `/admin/v1/messaging/*`. `message:moderate` opens only threads with a report; any other thread answers 404. `message:investigate` searches (buyer email, shop name, order number) and opens any thread, with a reason of 5–500 characters when nobody reported it. Reasons go in the POST body, never in a URL. Every open, every older page and every file opened writes one audit row; thread text is never in the audit log. Staff get file links only one at a time.
- **Lock, warn, restrict (MS-P9):** members see that a thread is locked but never the staff reason. A warning is a system line that only the warned side sees; it does not ring a bell and does not move the thread up. Buyer page, seller window and open conversation show the running restriction with Restrict and Lift. Already locked / not locked / not restricted → 409.
- **Returns lines (MS-T17):** `apps/workers/src/messaging/returns-hook.ts` writes one line per return event into the original parcel's thread (created when missing). `message.source_event_id` is unique, so a replayed event adds nothing. Each kind has its own text; the inspected line lists each item with its result. No bell; the line counts as unread for both sides.
- **Retention (MS-T15):** `messaging-retention` daily at 03:30 UTC (see `apps/workers/README.md` for the command). Six months start at the latest of: last message, the order's return window end (`RETURN_WINDOW_DAYS`), closed returns and closed disputes. An open return (also `rejected`, which can still be escalated), dispute or report keeps the thread. Files are deleted after the rows; a file that cannot be deleted is counted in the log.
- **Anonymize (MS-P3):** attachment rows and the stored files are deleted (admin anonymize and the deletion sweeper), message text stays, the other side sees "Former customer". Blocked attempts are kept until retention so repeat abuse stays visible.
- **Migrations:** `20270103100000_messaging_ms4_message_source_event_id`, `20270103100100_messaging_ms4_report_actions` (enum values, own migration).
- **Links:** a return line opens `/account/returns/<number>` for the buyer and `/returns?return=<number>` for the seller (new query parameter that opens the detail).
- **Also fixed:** the hourly media cleanup deleted every stored file older than one hour that was not in `catalog.media_asset`, so also message attachments, KYC documents, return and review photos and seller statements. It now sweeps only `product/` and `offer/`.
- **Also fixed:** the "Message seller" button texts (MS2) were missing from the messages sent to the browser (`catalog.messaging` in `client-messages.ts`).

### 4.2 API (MS-T6 – MS-T10)

- **MS-T6** Buyer `/messaging/v1/threads` (list with unread, cursor), `POST /threads` (`{ sellerId, productId? }` or `{ subOrderId }`, returns existing thread when there is one), `/threads/:id/messages` (cursor, newest first), `POST /threads/:id/messages`, `POST /threads/:id/read`, `POST /threads/:id/mute`. Seller `/seller/v1/messaging/...` same shape plus `POST /blocks`, saved replies. Admin `/admin/v1/messaging/...` (MS-T9).
- **MS-T7** Send checks in order: membership (404 otherwise, never 403, `16` IDOR), restriction (403 `MESSAGING_RESTRICTED`), lock (409 `THREAD_LOCKED`), block (pre-sale only, 409 `BLOCKED`), rate limit (429), length (422), screening (422 `CONTACT_DETAILS_NOT_ALLOWED`, attempt recorded; 3 in 24 h → staff flag in the reports queue as `message_attempts`). Seller-started pre-sale threads → 403.
- **MS-T8** Attachments: upload URL with purpose `message`, images re-encoded (EXIF removed) and moderated like review photos, PDF checked by magic bytes and size; served only through signed views to thread members and staff with access.
- **MS-T9** Staff: Service Admin (`message:moderate`) sees threads with a report; Admin / Super Admin (`message:investigate`) can search any thread by buyer, seller or order with a required reason; every open writes `audit_event` `messaging.thread_viewed`. Actions: lock / unlock thread, restrict account (MS-P9), warn (system message to that user).
- **MS-T10** Reports: `ReportTargetType` adds `message` (expand-only enum value in MS0, with `reportTargetTypeSchema` in contracts); "Report" on any received message (reason + note) → Reports tab; resolving can lock the thread or restrict the sender.

### 4.3 Realtime and notifications (MS-T11 – MS-T14)

- **MS-T11** New outbox events `messaging.message_sent`, `messaging.thread_read`; projected to `/buyer` `user:{buyerId}` and `/seller` `seller:{sellerId}` as `message.new` / `message.read` (payload ids only; clients refetch).
- **MS-T12** Typing: the gateway accepts one client event, `thread:typing { threadId }`, checks membership from a Redis set `messaging:thread:{id}:members` written by the API when the thread is opened (TTL 1 h), throttles to one per 3 s, and relays `message.typing` to the other side. No storage.
- **MS-T13** Bell (MS-D7): in-app notification `buyer.message_new` / `seller.message_new`, at most one unread bell entry per thread (replaced, not stacked), none for a muted thread, none for returns system lines; unread count badge on "Messages" in the header and seller nav. No email or push channel registered for these events. `seller.message_unanswered` bell after 24 h (MS-D8).
- **MS-T14** Fallback: when the socket is down, the open thread polls every 15 s and the unread badge every 60 s.

### 4.4 Jobs (MS-T15 – MS-T17)

- **MS-T15** `messaging-retention` (daily): recompute `keep_until` (MS-P2), delete threads past it with their messages and attachment files; log counts only.
- **MS-T16** `messaging-reply-stats` (nightly): seller reply buckets (MS-P6); `messaging-unanswered` (hourly): 24 h reminders.
- **MS-T17** Returns hook: the `47` return events add system messages to the parcel's order thread (created if missing): `return.requested`, `return.cancelled`, `return.inspected` (result per item), `return.replacement_sent` (incl. the failed and out-of-stock variants), `return.escalated`, `return.escalation_decided`, `return.sending_back`, `return.sent_back`. A return has no "refunded" event of its own: the refund line comes from `payment.refunded` when the refund row has a `return_id`. A replacement parcel (`sub_order.replacement_of_return_id`) has no thread of its own; its messages and lines go to the original parcel's thread.

### 4.5 Screens (MS-T18 – MS-T21)

- **MS-T18** Storefront: "Message seller" on product page (buy box seller and other offers), shop page and each order parcel; Messages page (`/account/messages`): thread list with unread, thread view with product / order card, attachments, "Seen", "typing…", report menu, mute; header badge.
- **MS-T19** Seller portal: Messages (All / Unread / Pre-sale / Orders, search by buyer or order number), thread view with order card and link, saved replies, block buyer (pre-sale), "Usually replies within X" preview on the dashboard.
- **MS-T20** Admin: Reports tab shows message reports with the thread; Messaging search page (investigate, reason prompt); thread view read-only with lock / restrict / warn; buyer and seller pages show active restrictions.
- **MS-T21** All copy in `next-intl`; one message per failure mode; 390 px first for the storefront and seller thread views.

### 4.6 Testing rules (MS-T22)

Integration tests on a scratch database; screening unit tests with tricky contact-detail cases; gateway test for typing membership; every batch typecheck, lint, tests clean, UI tests in Chrome on review, loading/error/offline sweep.

## 5. Batches

Each batch is built, stopped, committed by the owner, refreshed on review and verified by Claude before the next one. 5 batches (estimate in `21` was 4) because of the typing relay and the staff investigation page.

| Batch | Contents | Needs |
| --- | --- | --- |
| MS0 | Foundation: `messaging` schema (MS-T1–T5), `seller.reply_bucket`, contracts, permissions (`message:send` in the buyer bundle like `review:write`, `seller:messages:reply` granted to shop owners, `message:moderate`, `message:investigate`), shared screening module extracted from reviews (MS-P8), attachment purpose, `ReportTargetType` value `message` (MS-T10). | — |
| MS1 | Order threads: buyer and seller APIs and screens, attachments, send checks, read state, saved replies, return page link to the thread. Polling only. | MS0 |
| MS2 | Pre-sale threads from product and shop pages, product cards, blocks, rate limits, reply-speed stats and "Usually replies within X". | MS1 |
| MS3 | Realtime: outbox events, `message.new` / `message.read`, typing relay in the gateway, bell entries and unread badges, 24 h reminder. | MS2 |
| MS4 | Staff and lifecycle: message reports, restrictions, lock, investigation search with audit, retention job, returns system lines (MS-D12), anonymize handling (MS-P3). Manual tests in `Manual_UI_tests.txt`. | MS3, `47` RT1 |

## 6. UI Tests Specification

Use review with buyer@, a second buyer, seller@ (Apex), fx-seller-113@, admin@ (investigate), service@ (moderate). Two browsers side by side for live checks.

### Group A — Order threads (MS1)

- A1 Buyer order parcel → "Message seller" → thread with the order card; seller sees it under Orders with the order number.
- A2 Seller opens the thread from the seller order page first ("Message buyer") → buyer sees it on the order and in Messages.
- A3 Attach 2 images and a PDF → images shown, PDF downloads; a 12 MB file, a .exe renamed .pdf, and a 6th file are each refused with their own message.
- A4 Contact details: "0300 1234567", "me@gmail.com", "www.x.com", "wa.me/…", "zero three zero zero …" → not sent, message under the box, typed text kept; 3 tries in a day → staff flag.
- A5 2,001 characters → message under the box, no request.
- A6 Saved replies: add, insert, reorder, delete; 21st refused; with 20 saved, the messages stay readable (one scrolling row).
- A7 More than 30 messages → opens at the newest; scroll up loads older ones without a jump; a new message does not move the reader or drop the loaded ones. Pane made shorter (keyboard, 5 file chips) → the newest message stays in view.

### Group B — Pre-sale (MS2)

- B1 Product page → "Message seller" (buy box and another offer's seller) → one thread per seller with a product card; a second product adds a second card to the same thread.
- B2 Shop page → "Message seller" → same thread.
- B3 Seller blocks the buyer → buyer sees "You can't message this seller" on pre-sale; the order thread with the same seller still works.
- B4 11th new pre-sale thread in a day → refused with a message; 21 messages in a minute → slowed with a message.
- B5 Reply speed: a seller with fewer than 5 conversations shows nothing; with data shows the right bucket on shop and product page.

### Group C — Live (MS3)

- C6 Bell click opens that conversation; two messages in one unread conversation make one bell row.
- C1 Two browsers: message appears on the other side without reload; unread badge and bell (one entry per thread) update; opening the thread clears both.
- C2 "typing…" shows while the other side types and disappears after 5 s idle; "Seen" appears after the other side opens the thread.
- C3 Socket blocked → messages still arrive within 15 s (polling); no duplicate messages after reconnect.
- C4 Seller does not answer for 24 h → seller bell reminder (ask Claude to shift time on review).
- C5 No email arrives in Mailpit for any message.

### Group D — Staff, reports, lifecycle (MS4)

- D1 Buyer reports a message → service@ sees it in Reports with the thread; resolve with "Lock thread" → both sides see it locked, can read, cannot send.
- D2 Restrict the seller 7 days → seller sees "You can't send messages right now"; lift → can send.
- D3 admin@ Messaging search: reason required; opening a thread writes an audit row; service@ has no search page.
- D4 Return requested on a parcel → system line in the order thread with a link to the return; the return page links back.
- D5 Retention: a thread with last message over 6 months and nothing open is gone after the daily job; one with an open return stays.
- D7 Contact details tried 3 times in a day → a report "Tried 3 times in a day…" with Open conversation.
- D8 Warn the seller with a note → only the seller sees the red "Warning from Shopnetic" line with the note; the buyer sees nothing.
- D9 service@ opens a conversation from Reports (reported message marked red, no reason asked); the same URL after the report is resolved still opens, an unreported thread id → "not found, or nobody reported it".
- D10 Staff opens an attachment → the file opens in a new tab and the audit log has a row for it.
- D11 Seller checks a two-item return with one rejected → the line lists both items with their result.
- D12 Reported message far up in a long conversation → the staff page opens on it; when it is on an older page, a line says so.
- D6 Anonymized buyer: seller sees "Former customer", attachments gone, text kept.

### Group E — Permissions and security

- E1 Another buyer's or seller's thread id → 404; attachment link of another thread → refused.
- E2 Seller cannot start a pre-sale thread (no button; API 403).

### Group F — Loading, Error & Network Resiliency

- F1 Slow API → skeletons in thread list and thread view; switching threads shows the skeleton, not the old messages.
- F2 500 / malformed on send → localized message with Try again, typed text and chosen files kept; on list → message with Try again.
- F3 Offline → offline message on send; double click Send → one message.
- F5 Staff page: slow search and slow open → skeletons; 500 → message with Try again; offline → offline message; double click on Lock / Warn / Restrict → one request.
- F6 Report a message: 500 or offline → message under the form, note kept; double click → one report.
- F4 390 px: thread list and thread view usable, composer stays above the keyboard, 44 px buttons, no sideways scroll; dark mode readable.

## 7. Feature index rows

`FEATURE-INDEX`: "Buyer↔seller messaging, escalation to staff" (Phase 2b #2) moves to Planned, scheduled with this file; staff "in-chat mediation" stays out (MS-D9). Done counts change only when batches ship.

## 8. Not in this phase

Emails or push for messages (MS-D7); staff joining a chat as mediator (MS-D9); buyer↔buyer or staff↔user support chat (Service Admin console, `21` Phase 3); video attachments; scanning text inside images; message translation; chatbots / auto-replies beyond saved replies; seller penalties for slow replies (seller depth `21` #7); seller sub-account inbox assignment (seller depth).

## Changelog

- 2026-12-15 — SHIPPED. Chat scroll fix (20810ed9) passed on review for buyer and seller; block, saved replies, warn, restrict and lift also passed there. Known limit: a staff warning or lock is not pushed live; an open chat shows it on its next refresh.
- 2026-12-15 — Recheck on review (4d19aef4): all fixes checked there pass. One new issue fixed in main: when the chat pane got shorter (phone keyboard, long draft, file chips) it no longer showed the newest message; it now stays at the end unless the reader scrolled up.
- 2026-12-15 — Verified and fixed (Claude; fixes checked live on a local scratch stack, recheck on review pending). **Chat pages:** fixed-height chat that opens at the newest message and keeps loaded older pages when a live message arrives; "Show more conversations" after 20; drafts and files kept per conversation; late answers of another conversation ignored; `?threadId=` in the URL and bell links; opening a conversation clears the badge and the bell; failed send does not upload files again; a missing conversation says so and has no composer; saved replies in one scrolling row. **Product card:** this seller's price, working picture and link. **Files:** checked again at send, pictures load from another origin, files uploaded but never sent are deleted after a day by `messaging-retention`. **Screening:** size lists ("28 30 32 34") and a missing space after a full stop are allowed. **Races:** daily limit, product card, saved replies, 3-tries flag and the one-bell-per-conversation rule use advisory locks. **Rules:** a restricted buyer cannot push product cards; blocked or locked conversations do not count for the 24 h reminder or reply speed; the 3-tries report also sends the staff event. **Staff:** the conversation opens on the reported message (or says it is older); report labels are words, not codes.
- 2026-12-15 — MS4 built (started by agy, finished by Claude), review pending: message reports and actions, staff search and audited opens, lock / warn / restrict, returns lines, 6-month retention, files deleted on anonymize. Details in "MS4 as built".
- 2026-12-15 — MS3 built: outbox projection (`message.new`, `message.read`), Redis thread membership + `thread:typing` relay with 3 s throttle, 5 s typing indicator, Seen receipt, polling pause/resume on socket connect/disconnect, in-app-only bell coalescing per thread, live header/nav unread badges, and hourly `messaging-unanswered` 24 h reminder job/CLI.
- 2026-12-15 — MS2 built: pre-sale threads from PDP & shop page, product cards with de-dup, 10/UTC-day new pre-sale thread limit, pre-sale buyer name privacy (`First Name + Last Initial`), seller pre-sale block/unblock + settings block list, reply-speed buckets + nightly `messaging-reply-stats` worker/CLI, and seller dashboard reply-speed card.
- 2026-12-15 — MS1 built: buyer & seller order threads, MS-T7 send checks, attachments, forward-only read state, `reply_stat`, saved replies, storefront & seller `/messages` UI with 15 s/60 s polling, and order/return links.
- 2026-12-15 — MS0 foundation built (schema, migrations, contracts, permissions, shared screening, upload purpose `message`, `ReportTargetType` `message`, event payload types).

- 2026-12-11 — Plan written. Owner decisions MS-D1–MS-D12 taken (product, shop and order threads; seller starts only on orders; contact details blocked; staff see reported threads + audited investigation; images + PDF 10 MB; 6-month retention; bell only, no emails; reply speed shown; report only, no staff in chat; seller blocks pre-sale only; seen + typing; returns post into order threads). Claude's proposals MS-P1–MS-P9 wait for the owner's OK. Batches MS0–MS4.
- 2026-12-14 — Checked against current code (Claude): return event names in MS-T17 corrected (no `return.decided` / `return.refunded`; refund line from `payment.refunded`); replacement parcels use the original parcel's thread; gateway section lists today's client events and `/catalog`; `ReportTargetType` enum value `message` placed in MS0; return window named (`RETURN_WINDOW_DAYS`). FEATURE-INDEX row set to Planned, scheduled. No decision changes.
- 2026-12-15 — Owner accepted MS-P1–MS-P9 and asked for agy build briefs (`tmp/agy-messaging/`, RULES + MS0–MS4; agy builds, Claude verifies). Details fixed for the briefs: buyer permission `message:send`; order threads for any parcel status; "a few hours" = up to 6 h and unanswered turns over 24 h count (capped 7 days); no bell for muted threads or returns lines; return page links to the thread in MS1.
