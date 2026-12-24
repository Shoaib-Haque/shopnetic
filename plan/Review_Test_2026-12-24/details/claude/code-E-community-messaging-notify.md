# E — Community, messaging, realtime and notifications (code sweep 2026-12-23)

Target: `/var/www/html/idea/shopnetic-review` (dev-shb, HEAD 1c2a0d99). Read-only. All paths below are relative to that checkout.
Shorthand: **COM-nn** = finding in this file; **F-nnn** = Gemini finding being checked.

## Coverage

| Sub-area | Result |
| --- | --- |
| Reviews: create / edit / hidden-stays-hidden / vote / admin moderate (`apps/api/src/reviews/reviews.service.ts`) | checked, findings: COM-07, COM-10 |
| Q&A: ask / answer / seller answer / seller lists (`qa.service.ts`, `pdp-qa-section.tsx`) | checked, findings: COM-02, COM-08 |
| Reports: create / admin list / resolve incl. suppress + message actions (`reports-disputes.service.ts`) | checked, findings: COM-04, COM-05, COM-06, COM-09 |
| A-to-Z disputes: open under lock, withdraw, seller respond, admin adjudicate, SLA sweeper (read headers only), escrow check | checked, findings: COM-06 |
| Seller Reviews / Q&A / Disputes UI (`apps/seller/src/features/reviews/seller-reviews-view.tsx`) | checked, findings: COM-03, COM-11 |
| Admin Disputes & Reports UI (`apps/admin/src/features/disputes/disputes-admin-view.tsx`) | checked, findings: COM-03 |
| Messaging API: membership 404, send pipeline, contact screening + attempts flag, attachments, read state, mute, block, saved replies, reports (`messaging.service.ts`) | checked, findings: COM-12 |
| Messaging staff access: moderate vs investigate, reason rule, audit per open, lock / warn / restrict / lift (`admin-messaging.service.ts`, `messaging-moderation.ts`) | checked, findings: COM-05 |
| Messaging workers: retention + unsent-file sweep, unanswered reminder, reply-speed bucket (`apps/workers/src/messaging/*`) | checked, clean |
| Messaging migrations (`20270101100000_messaging_ms0_schema` etc.): FKs, cascades, unique / partial indexes | checked, clean |
| Messaging UIs (storefront `messages-view.tsx`, seller `seller-messages-view.tsx`, admin `admin-messaging-view.tsx` / `thread-panel.tsx`): send patches in place | checked, clean (grep-level for reload patterns; not read end to end) |
| Realtime gateway (`apps/realtime/src/server.ts`): tickets, one ns per ticket, renew sweep, queue rooms, typing relay | checked, findings: COM-01, COM-12 |
| Realtime tickets (`apps/api/src/notifications/realtime-ticket.service.ts`) | checked, findings: COM-01 |
| Notification dispatch: prefs, locked channels, quiet hours deferral, idempotency, bell coalescing, push TTL, template lookup (`apps/workers/src/notifications/notification-dispatch-processor.ts`) | checked, findings: COM-13 |
| Preferences API + UI (`notifications.service.ts` get/update/marketing opt-out, storefront prefs view) | checked, findings: COM-13 |
| Template CMS: upsert / preview / test send (`notifications.service.ts`, `notification-templates-view.tsx`) | checked, findings: F-018 part (see below) |
| Web push subscribe / takeover / revoke | checked, clean |
| Staff session list UI (`apps/admin/src/features/staff-sessions/components/session-list.tsx`) | checked, findings: F-027 part (see below) |
| Plan docs `plan/35`, `plan/48`, `plan/15` vs code | checked, findings: COM-01 (plan/15 claim), F-035 / F-036 |
| NOT done | Storefront review form modal and dispute modal read end to end; `text-screening.ts` rules; SLA sweeper body; digital-dispute refund path (belongs to plan/51 sweep); messaging UIs line-by-line; web push service worker. No tests were run. |

## Gemini findings

- **F-010 item 6** (seller `submitAnswer` reload) — CONFIRMED. `apps/seller/src/features/reviews/seller-reviews-view.tsx:170` calls `void load()` after a saved answer; `load` sets `setLoading(true)` (`:64`), so the whole Questions tab goes back to the skeleton. The API returns the created answer (`qa.service.ts:210-224`), which could be appended.
- **F-010 item 7** (PDP Q&A `handleAnswer`) — CONFIRMED. `apps/storefront/src/features/reviews/pdp-qa-section.tsx:154` `void load()` with no cursor; `load` sets `setLoading(true)` (`:42`) and replaces `items` (`:59`), so "Load more" pages are lost. (Asking a question does patch in place, `:108-110`.)
- **F-010 item 8** (PDP `handleReviewSaved`) — CONFIRMED, with a nuance. `apps/storefront/src/features/reviews/pdp-reviews-section.tsx:204-207` reloads the list (`loadReviews` sets `setLoading(true)`, `:56`). The rating summary does change on save, so a refetch of the summary is fair, but the list could be patched and loaded pages kept.
- **F-012** (raw UUID fallbacks) — CONFIRMED as code, impact low. `reviews.service.ts:654` `productTitle: … : r.productId`, `:657` `authorLabel: emailMap.get(r.accountId) ?? r.accountId`; `qa.service.ts:333` and `:440` `: r.productId` / `: q.productId`; `apps/admin/src/features/wallet/wallet-cashouts-view.tsx:300` `{row.buyerEmail ?? row.buyerAccountId}`. Products and accounts are soft-deleted / anonymized, not removed, so the fallback rarely fires; `reports-disputes.service.ts:288-294` already shows the `(deleted)` pattern to copy.
- **F-018 (template part)** — PARTLY. `notifications.service.ts:319-367` takes no `expectedVersion`. Two saves at the same moment both compute `latest.version + 1`, and the second gets P2002, which becomes 409 (`:358-363`, unique `notification_template_key_channel_locale_ver_key` in `schema.prisma:395`). So the true race is caught. The stale-editor case is not caught: staff A opens v3, B saves v4, A saves, and A's text becomes v5 and silently replaces B's. Old versions stay in the table, so nothing is lost for good, but there is no conflict message. The UI does not send a version (`notification-templates-view.tsx:108-117`).
- **F-025** (non-message report resolve without lock) — CONFIRMED. `reports-disputes.service.ts:373-383`: the `FOR UPDATE` + open-status check runs only `if (isMessage)`. For product, seller and review reports, two clicks or two staff both write `REPORT_RESOLVED` to the outbox (`:483-496`) and both write `report.resolved` audit rows (`:501-515`). A resolved or dismissed report can also be re-resolved later (for example dismissed, then actioned). A second `listing_suppressed` fails with the misleading 422 "Selected seller has no active offers" (`:443-447`), because the first call already suppressed them.
- **F-026** (raw enums in seller UI) — CONFIRMED, and wider. `seller-reviews-view.tsx:352` `{a.authorType}`, `:403` `{d.status}`, plus `:415` `{m.senderRole}` (not in Gemini's list). The admin console has the same `{m.senderRole}` at `disputes-admin-view.tsx:247`. See COM-11.
- **F-027 (staff sessions part)** — CONFIRMED. `apps/admin/src/features/staff-sessions/components/session-list.tsx:92` `list.refresh()` after a bulk revoke. The single revoke patches (`:76`). A bulk "revoke all others" could be patched with `setItems(prev => prev.filter(s => s.isCurrent))`.
- **F-035 (plan/15 part)** — CONFIRMED. `plan/15-realtime-and-notifications.md:42` lists only `disputes`, `reports`, `payouts`. The code also opens `wallet` (`wallet:manage`) and `campaigns` (`campaign:manage`) (`realtime-ticket.service.ts:16-22`). Line 63 does mention the wallet room, so the doc is inconsistent with itself. See also COM-01: the line 43 claim about revoked sessions is wrong.
- **F-036** (plan/35 UI test section) — CONFIRMED. `plan/35-reviews-ratings-and-disputes.md:179-220` has no Loading / Error / Network resiliency group. Rows are out of order: Group 1 `1.1, 1.3, 1.2` (`:183-185`), Group 2 `2.1, 2.3, 2.2` (`:191-193`). Row 5.5 (`:218`) and section 4 (`:158`, "only a delivered card parcel … within 7 days") do not mention digital parts. Those take only `materially_different` (`packages/contracts/src/reviews.ts:291-296`), with the 14-day window from `plan/51` DG-T16.
- **F-037** (plan/35 rows review pending) — CONFIRMED (status note, not a defect). `plan/FEATURE-INDEX.md:428-431` all say "Built, review pending", and `plan/35:3` says the same.

## Findings

### COM-01 — Revoked session keeps getting realtime tickets until its access token expires (MED)
- **File:** `apps/api/src/notifications/realtime-ticket.service.ts:36-68`; `apps/api/src/auth/auth.guard.ts:28-44`; `apps/api/src/auth/staff-auth.guard.ts:28-42`; claim in `plan/15-realtime-and-notifications.md:43`.
- **What is wrong:** `issue()` signs a ticket for whatever `sessionId` the guard decoded. Neither `AuthGuard` nor `StaffAuthGuard` checks `identity.session.revoked_at` (`schema.prisma:143`); they only verify the JWT. A remotely revoked session's access token stays valid for `JWT_ACCESS_TTL_SECONDS` (default 900, max 3600, `apps/api/src/config/env.ts:28`), so the BFF can keep minting renew tickets for it.
- **Failure scenario:** A Super Admin revokes a lost laptop's staff session from the session manager. That laptop's `/admin` socket keeps renewing for up to 15 minutes plus the 5-minute renew window. During that time it receives queue alerts and bells (dispute, report, wallet, campaign rooms). plan/15 says the socket closes within 5 minutes.
- **Fix:** In `RealtimeTicketService.issue`, load the session by `sessionId` and refuse when it is revoked or expired. Checking sessions in the guards would fix more, but belongs to the identity owner. Then correct plan/15 line 43 to match.
- **Confidence:** likely. Whether the BFF refreshes the access token on its own clock decides the exact window.
- **Live check idea:** Sign in to admin on browser A and open DevTools Network (WS). On browser B, revoke A's session. Watch A's `auth:renew` (or `POST /admin/v1/realtime/ticket`) still return 200 after the revoke, and the socket stay open more than 5 minutes.

### COM-02 — Flagged questions and answers have no staff path: stuck in `under_review` forever (MED)
- **File:** `apps/api/src/reviews/qa.service.ts:106-107` and `:180-181` (status `under_review` when screening flags). No admin Q&A controller exists: the only admin reviews endpoints are in `admin-reviews.controller.ts:21-51`, which cover reviews only. `createAnswer(…, { asStaff })` (`qa.service.ts:162-164`) has no caller (`grep asStaff` finds nothing outside `qa.service.ts`). `ReportTargetType` has no question or answer target (`reports-disputes.service.ts:82-142`).
- **What is wrong:** `plan/35:12` and invariant 3 (`:29-30`) promise screening for Q&A and a moderation queue, plus staff answers. A flagged question never shows and is never reviewed. An abusive question that passed screening cannot be hidden or reported.
- **Failure scenario:** A buyer asks "is it waterproof? see example dot com". Screening flags it as `under_review`. No admin page lists it. The buyer's question is gone for good, and the UI already told them "Question saved" (see COM-08).
- **Fix:** Add `GET /admin/v1/questions?status=under_review` and `POST …/:id/moderate` (publish or hide, audited) on the reviews moderation page, and a staff answer endpoint. Or add `question` / `answer` to report targets. Agree the scope with the owner first, since plan/35 does not spell out a Q&A queue UI.
- **Confidence:** sure for the code; whether a Q&A queue was ever planned is for the owner to say.
- **Live check idea:** `POST /reviews/v1/questions` with text containing a phone number, then run `SELECT status FROM review.product_question ORDER BY created_at DESC LIMIT 1;` and get `under_review`. Search the admin app for any page that lists it.

### COM-03 — Admin Disputes & Reports and seller Reviews / Q&A / Disputes show only the first page (MED)
- **File:** `apps/admin/src/features/disputes/disputes-admin-view.tsx:49-87` fetches `/api/admin/disputes` or `/api/admin/reports` once, with no cursor and no status, and never reads `meta.nextCursor`. `apps/seller/src/features/reviews/seller-reviews-view.tsx:59-92` does the same, reading `json.data` only. The APIs page at 20 (`reports-disputes.service.ts:186-193` newest first; `:782-791`; `qa.service.ts:286`, `:413`). Seller disputes are capped at 30 with no cursor at all (`reports-disputes.service.ts:698-703`); buyer disputes the same (`:640-644`).
- **What is wrong:** Anything past item 20 cannot be reached. Reports sort newest first, so the oldest pending reports are the ones hidden. `investigating` reports are never listed, because the view never sends `status` and the API defaults to `pending` (`:184`), while `investigating` is an allowed resolve status (`packages/contracts/src/reviews.ts:179`). A report moved to "investigating" disappears from the UI.
- **Failure scenario:** 25 product reports are pending. Staff see 20; the 5 oldest stay unseen until newer ones are resolved. A seller with 40 reviews cannot reply to the 20 oldest.
- **Fix:** Use the existing cursor (a "Load more" button like `reviews-moderation-view.tsx:238-245`) and a status filter on Reports. Add a cursor to the seller disputes list.
- **Confidence:** sure.
- **Live check idea:** Seed 21 pending reports (`POST /reviews/v1/reports` 21 times from one buyer, which also shows COM-09), open admin `/disputes` Reports tab, and count 20 cards with no way to reach the 21st.

### COM-04 — Report resolve: `investigating` stores an action that was never applied; admin re-resolves allowed (LOW)
- **File:** `apps/api/src/reviews/reports-disputes.service.ts:362-367`, `:384-392`, `:394`.
- **What is wrong:** The "action fits" check and the action itself run only when `status === 'actioned'`, but `actionTaken` is saved for any status. `{status:'investigating', actionTaken:'review_hidden'}` saves `action_taken = review_hidden` with the review still published. Re-resolving a closed non-message report is the F-025 issue.
- **Failure scenario:** The audit log and the report row say "review_hidden" while the review is still on the PDP.
- **Fix:** For any status other than `actioned`, force `actionTaken = 'none'`, or refuse with 422. Apply the open-status `FOR UPDATE` guard to every target type (fixes F-025 too).
- **Confidence:** sure.
- **Live check idea:** `POST /admin/v1/reports/<id>/resolve {"status":"investigating","actionTaken":"review_hidden","resolutionNote":"check"}`, then `SELECT status, action_taken FROM review.misinformation_report WHERE id=…` and the review's status.

### COM-05 — Message report actions need only `report:resolve`, not `message:moderate` (LOW)
- **File:** `apps/api/src/reviews/admin-disputes.controller.ts:40-41` (`REPORT_RESOLVE` only) → `reports-disputes.service.ts:480-481` → `applyMessageAction` (`:521-543`) locks the thread, warns, or restricts the account. The same actions on the messaging pages need `message:moderate` (`apps/api/src/messaging/admin-messaging.controller.ts:32-33`).
- **What is wrong:** Two permission gates guard the same action. In the seeded roles both permissions go together (`packages/auth/src/permissions.ts:208-209`), so nothing breaks today. A custom role with `report:resolve` but not `message:moderate` can still lock threads and restrict accounts, bypassing CODING-RULES permission-driven RBAC.
- **Fix:** In `resolveReport`, when `messageAction` is set, `assertCan(actor, Permission.MESSAGE_MODERATE)`. The service needs the `Actor`, not just the account id.
- **Confidence:** sure (code); impact only with custom roles.
- **Live check idea:** Create a temporary role with only `report:resolve` and `staff:read`, resolve a message report with `thread_locked`, and get 200. Remove the role afterwards.

### COM-06 — Report and dispute evidence keys are accepted unchecked and never shown (LOW)
- **File:** `packages/contracts/src/reviews.ts:174`, `:325`, `:331` (any 1–512 char string). Stored at `reports-disputes.service.ts:153` (`evidenceKeys`), `:606` and `:759` (`attachmentKeys`). Never returned: admin dispute messages map only `id, senderRole, body` (`:810-815`), and reports leave `evidenceKeys` out (`:304-334`). No UI sends them (`grep evidenceKeys|attachmentKeys` in storefront and admin finds messaging only).
- **What is wrong:** plan/35 rows 4.1 / 5.1 talk about photo evidence, but there is no upload, no ownership check (unlike `assertOwnMedia` for reviews, `reviews.service.ts:70-80`, or the `messages/<threadId>/` prefix check in messaging, `messaging.service.ts:1011-1016`), and no display. If someone later adds `viewUrls(keys)` for these, a buyer could point at another user's private object (KYC, invoices) and staff would get a signed link to it.
- **Fix:** Drop the fields from the inputs, or add an upload purpose with an `evidence/{accountId}/` prefix check and existence check, and show signed links in the admin console.
- **Confidence:** sure.
- **Live check idea:** `POST /reviews/v1/disputes` with `attachmentKeys:["kyc/anything.pdf"]` and get 200; `SELECT attachment_keys FROM review.dispute_message ORDER BY created_at DESC LIMIT 1;` shows it stored.

### COM-07 — Concurrent review create or vote gives 500 instead of 409 / idempotent result (LOW)
- **File:** `apps/api/src/reviews/reviews.service.ts:407-413` (check, then `create` at `:418-440`); `:546-569` (vote read, then `reviewVote.create`). `AllExceptionsFilter` has no P2002 mapping (`grep P2002 apps/api/src/common` finds nothing).
- **What is wrong:** A check-then-insert on unique keys (`productId_accountId`, `reviewId_accountId`) with no catch. Two requests at the same moment: the second hits P2002, which becomes a generic 500.
- **Failure scenario:** A double tap on "Helpful" from two tabs, or a retried review submit on a slow network, shows "Something went wrong" while one row was written.
- **Fix:** Catch P2002 and map it to 409 `CONFLICT` (review) or re-read and return the current counts (vote). Or lock the review row `FOR UPDATE` in `voteReview`.
- **Confidence:** likely.
- **Live check idea:** Fire two `POST /reviews/v1/reviews/<id>/vote {"helpful":true}` in parallel with the same buyer token (`curl … & curl …`); one returns 500.

### COM-08 — A question held for screening is shown as posted, and questions are accepted on any product (LOW)
- **File:** `apps/storefront/src/features/reviews/pdp-qa-section.tsx:107-112` prepends the created question and shows "questionSaved". The DTO has no status (`qa.service.ts:129-137`) although the row may be `under_review` (`:106-107`). `qa.service.ts:98-104` checks only that the product row exists: no `status: 'active'`, no `deletedAt: null`, unlike messaging (`messaging.service.ts:474-477`).
- **Failure scenario:** The buyer sees their question at the top; after a reload it is gone (held, and per COM-02 never reviewed). Questions can also be added to archived products by id.
- **Fix:** Return `status` (or a `held` flag) and show "Your question will appear after a check". Filter the product by active and not deleted.
- **Confidence:** sure.
- **Live check idea:** Ask a question containing an email address on a PDP: it shows; reload: it is gone.

### COM-09 — Product, seller and review reports are not de-duplicated per reporter (LOW)
- **File:** `apps/api/src/reviews/reports-disputes.service.ts:143-176` (always `create`). Only the rate limit 15/min applies (`reports-disputes.controller.ts:28-29`). Message reports do de-dup (`messaging.service.ts:1492-1505`).
- **Failure scenario:** One buyer files the same counterfeit report 15 times a minute, filling the 20-row admin queue (COM-03) and firing 15 `report.new` admin bells.
- **Fix:** Return the reporter's open report for the same `(targetType, targetId[, sellerId])`, as message reports do, under a lock or partial unique index.
- **Confidence:** sure.
- **Live check idea:** Post the same `/reviews/v1/reports` body 3 times, then `SELECT count(*) FROM review.misinformation_report WHERE target_id=… AND status='pending';` returns 3.

### COM-10 — Editing someone else's review returns 403, not 404 (LOW)
- **File:** `apps/api/src/reviews/reviews.service.ts:478-480`. Also `qa.service.ts:275` (seller answering a product they don't sell) and `:368` (reply).
- **What is wrong:** The project rule is 404, not 403, on other people's rows (`plan/48` MS-T7, `16` IDOR). Review ids are public on the PDP, so little leaks. It is still inconsistent with messaging and disputes, which use 404.
- **Fix:** Throw `NOT_FOUND` for "not yours" in `updateReview`. Keep 403 for the seller-scope cases if the owner prefers.
- **Confidence:** sure.
- **Live check idea:** `PATCH /reviews/v1/reviews/<another buyer's id>` returns 403.

### COM-11 — Seller reviews view: local DTO copies and unchecked JSON casts; dispute card hides the claim reason (LOW)
- **File:** `apps/seller/src/features/reviews/seller-reviews-view.tsx:20-45` (local `SellerQuestionRow` / `SellerDisputeRow` interfaces, CODING-RULES B3); `:80-85` (`json.data as SellerReviewRow[]`, B4/B5, no Zod parse, unlike the admin view at `disputes-admin-view.tsx:65-68`); raw enums at `:352`, `:403`, `:415` (F-026). `claimReason` is fetched but never shown; there is also no amount on the card.
- **Fix:** Add or reuse seller list schemas in `@shopnetic/contracts` and parse them; translate `authorType`, `status`, `senderRole` and show the reason (the `t.has(...)` pattern from the admin view).
- **Confidence:** sure.
- **Live check idea:** Open seller `/reviews` → Disputes and see `seller_response_pending` and `buyer:` printed raw.

### COM-12 — Typing indicator stops after an hour of a quiet open conversation (LOW)
- **File:** `apps/api/src/messaging/messaging.service.ts:845-857` (members set TTL 3600, refreshed only by `listMessages`); `apps/realtime/src/server.ts:287-299` (non-member or expired set means typing is silently dropped). While the socket is up, the clients stop polling (`plan/48` MS3 as built), so nothing calls `listMessages` until a message arrives.
- **Failure scenario:** Buyer and seller keep a thread open; after 60 minutes without a new message, "typing…" never appears for either side until someone sends.
- **Fix:** Refresh the set on `markThreadRead` and `sendMessage` too, or let the gateway fall back to an API membership check when the set is missing.
- **Confidence:** likely.
- **Live check idea:** Open a thread on both sides, run `redis-cli -p 6380 DEL messaging:thread:<id>:members` (same as TTL expiry), type on one side, and see no indicator on the other.

### COM-13 — Notification preferences: unknown event key gives 400 (not 422), and channels are not checked against the event (LOW)
- **File:** `apps/api/src/notifications/notifications.service.ts:162-168` (`VALIDATION_ERROR` with status 400 and no `fields[]`, against H2 and `VALIDATION-RULES`); `:170-200` upserts any `channel` even if the event does not offer it, and any audience's event.
- **What is wrong:** Junk preference rows are harmless today, but they show up in the quiet-hours fallback (`notification-dispatch-processor.ts:229-231` takes quiet hours from any row) and in counts.
- **Fix:** Return 422 with `fields:[{field:'preferences.N.eventKey'}]`. Skip or reject channels not in `def.channels` and events outside the caller's audience.
- **Confidence:** sure.
- **Live check idea:** `PUT` preferences with `{"eventKey":"nope","channel":"email","enabled":false}` returns 400; with `{"eventKey":"buyer.order_confirmed","channel":"sms"…}` from the seller app it stores a row.

## Deferred, not flagged

- Q&A answers by buyers without a purchase are allowed and labelled not verified (`qa.service.ts:168-178`); plan/35 line 12 wording is loose. Owner question, not flagged as a bug.
- SMS channel: payloads carry no `phone`, so SMS is skipped with a log (`notification-dispatch-processor.ts:640-650`); no SMS templates are seeded (36 event/channel pairs without a default template, all `sms` plus `campaign.promo` email). SMS is not a launched channel. Note: a delivery row stays `pending` in that skip.
- Seller depth (penalties from reply speed), fraud rules engine, support ticketing: `plan/21` Phase 2b #7 / #8 and Phase 3.
- Web Push browser check: listed as review pending in AGENTS.md, not re-tested here.
- Disputes opened without `BuyerActiveGuard` (`reports-disputes.controller.ts:43-46`): probably on purpose (a suspended buyer still needs recourse); confirm with the owner.
- Seller thread search loads every thread and buyer address of the shop per query (`messaging.service.ts:691-733`), and `resolveSellerProductIds` loads every offer (`qa.service.ts:238-258`). These are speed concerns at scale, for the launch load test.
- Audit rows for review moderation, report resolve and dispute adjudicate are written after the transaction commits (`reviews.service.ts:710`, `reports-disputes.service.ts:501`, `:990`). Messaging moderation writes them inside the transaction. Same class as Gemini F-032; left to the payments / returns sweep.
