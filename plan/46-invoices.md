# 46 — Invoices, credit notes and packing slips

Status: SHIPPED 2026-12-09 (Stripe test mode) — owner decisions taken 2026-12-08; INV1, INV2a (+fix), INV2b and INV3 (+fix, fix2) all passed on review.
Related: `12-cart-checkout-orders.md` (section 10, documents), `33-tax-and-vat-engine.md` (tax recorded at the same moment, TX-D5), `42-order-lifecycle.md` (pickup, COD delivery, refunds), `44-stripe-payments.md` (card capture, refunds), `45-payouts.md` (P5 statements: `pdfkit`, private bucket, signed downloads), `15-realtime-and-notifications.md` (transactional emails).

Shorthand in this file: **INV-D** = owner decision, **INV-T** = technical decision taken by Claude, **INV1…INV3** = build batches, **document** = an invoice or a credit note (stored), **slip** = a packing slip (never stored), **paid moment** = card captured at pickup, or cash handed over at COD delivery.

## 0. Owner decisions (2026-12-08)

| # | Decision |
| --- | --- |
| INV-D1 | **Three documents:** a PDF **invoice per parcel**, a **credit note** for each refund we make, and a **packing slip** for the seller. No whole-order receipt (the order page and confirmation email cover it). |
| INV-D2 | **Invoice at the paid moment:** card at pickup (capture), cash on delivery at handover — the same moment tax is recorded in Stripe (`33` TX3). A parcel cancelled before that never gets an invoice. |
| INV-D3 | **One gap-free sequence per year for the whole platform:** `SN-INV-2026-000001`; credit notes have their own: `SN-CN-2026-000001`. A number is taken in the same database transaction that stores the document. |
| INV-D4 | **The seller is the seller of record:** legal name and **business address** (new field, INV-D11). The tax line says sales tax was **collected and remitted by Shopnetic as marketplace facilitator**. Shopnetic's legal name and address in the footer. |
| INV-D5 | **Full detail:** document number and dates, order and parcel numbers, buyer name and shipping address, each line with quantity, unit price, discount, tax code and tax; shipping and its tax; totals; payment method (card brand + last 4, or cash); "Tax exempt" note when the buyer was exempt. |
| INV-D6 | **Never changed.** Made once from a snapshot, PDF stored in the private bucket. Corrections only by credit note; an invoice is never edited or regenerated. English only for now. |
| INV-D7 | **Downloads on the order pages and email attachments.** Buyer, seller and admin download from their order pages (short signed links through the BFFs). The PDF is also **attached to the existing emails**: invoice on "picked up" (card) or "delivered" (cash); credit note on "refunded". |
| INV-D8 | **Retry, then flag.** A worker job with retries; the page shows "Invoice being prepared"; still missing after 1 hour → an issue for admin (like `tax_not_recorded`). |
| INV-D9 | **Credit notes for our refunds only:** full refund (send-back, admin refund) and refused at the door (items, shipping kept). A lost chargeback gets no credit note — the bank decided it; the admin order page shows it as today. |
| INV-D10 | **The minute sweep is the backfill** (owner, 2026-12-09; was a separate one-off script). Parcels paid and refunds made before release get their documents on the sweep's first runs after deploy, numbered in payment-date order (`document-issue` worker concurrency 1); no emails. No backfill script. |
| INV-D11 | **New seller business address field** (owner, 2026-12-08). The seller fills it in onboarding and shop settings; admin sees it on the seller page. Sellers have only a legal name and country today. |
| INV-D12 | **Packing slip on demand, no prices.** The seller (and admin) prints it from a confirmed parcel; made on click, not stored. Shows the parcel code once the parcel is packed (left out before packing), ship-to name and address, items and quantities. |
| INV-D13 | **Anonymized buyers: invoices stay as issued** (owner, 2026-12-09). Tax law requires keeping invoices, which is a legal-obligation exception to erasure. Anonymize (`43` BM-D3) does not touch `orders.document` or the stored PDFs. The buyer can no longer sign in, so only seller and admin can download them. A parcel paid after anonymizing cannot happen (anonymize is refused while a parcel is open). The backfill prints whatever the order still holds (empty name and street show as "—"). |
| INV-D14 | **Gemini (agy) builds INV2a, INV2b and INV3** (owner, 2026-12-09) from the briefs in `tmp/agy-invoices/`. Claude verifies each batch on review before the next is sent. |

## 1. Where we start (built before this phase)

- Paid moments exist: card capture at pickup (`44` S1), COD handover at delivery (`42` OL-6); refunds via send-back, admin refund and refused at the door (`42`, `44`). Each already triggers a `tax-record` job (`33` TX3) and a buyer email (`buyer.parcel_picked_up`, `buyer.parcel_delivered`, `buyer.payment_refunded`, locked email channel).
- Line tax, tax codes, shipping tax and exempt flag are stored per parcel (`33` TX1–TX2); the admin order page shows them.
- `45` P5 makes PDFs with `pdfkit` in `apps/workers/src/statements/`, stores them in the private bucket and serves signed downloads.
- The mail job (`apps/workers/src/mail/mail-processor.ts`) sends text only, no attachments.
- `seller.seller` has `legal_name` and `country`; no address. Warehouses have addresses (ship-from).

## 2. Worked example

Buyer pays $20.23 by card for one parcel: Classic Cotton Tee $14.03, shipping $4.99, CA tax $1.21.

| When | What happens |
| --- | --- |
| Pickup (capture) | `invoice-issue` job: snapshot → number `SN-INV-2026-000042` → PDF `documents/invoices/2026/SN-INV-2026-000042.pdf` → row in `orders.document`. The "picked up" email waits for it and goes out with the PDF attached. |
| Refused at the door | Refund $15.24 (items + items tax). `credit-note-issue` job: `SN-CN-2026-000007` for −$14.03 items and −$1.21 tax, shipping kept, linked to invoice 42. The "refunded" email carries it. |
| Any time | Buyer, seller and admin order pages show "Invoice SN-INV-2026-000042" and "Credit note SN-CN-2026-000007" with Download buttons. |

## 3. Technical design (INV-T, taken by Claude)

### 3.1 Data (INV-T1 – INV-T4)

- INV-T1 Migration (expand only): `orders.document` (id, kind `invoice|credit_note`, number unique, year, sub_order_id, refund_id null (credit notes), invoice_id null (credit note → its invoice), snapshot Json, pdf_key null, issued_at, created_at, updated_at). Unique (sub_order_id) where kind = invoice; unique (refund_id) where kind = credit_note. Append-only: no update except `pdf_key` once (set when the PDF is stored).
- INV-T2 `orders.document_sequence` (kind, year, last_no). The number is taken with `UPDATE … SET last_no = last_no + 1 RETURNING` inside the transaction that inserts the document, so a rollback leaves no gap. Format `SN-INV-YYYY-NNNNNN` / `SN-CN-YYYY-NNNNNN` (year in UTC).
- INV-T3 Snapshot (zod schema in `@shopnetic/contracts`, versioned `v: 1`): seller legal name + business address, buyer name + shipping address, lines (title, variant, qty, unit, discount, tax code, tax), shipping + shipping tax, totals, payment method, exempt flag, order/parcel numbers, paid-at, platform legal block from env. The PDF is rendered from the snapshot only, so it can be re-rendered byte-identical if the file is lost.
- INV-T4 `seller.seller.business_address` Json null (same zod address shape as warehouses). If empty at the paid moment, the snapshot uses the default warehouse address and marks `addressSource: 'warehouse'`; a banner asks the seller to fill it in. The invoice is never blocked by a missing address.

### 3.2 Rendering (INV-T5 – INV-T6)

- INV-T5 New package `@shopnetic/documents` with `pdfkit` renderers (invoice, credit note, slip) and message strings from `@shopnetic/i18n` (`en`). Used by workers (stored documents) and the API (slips on demand). The `45` statement renderer stays where it is (A3).
- INV-T6 Platform legal block from env (`PLATFORM_LEGAL_NAME`, `PLATFORM_LEGAL_ADDRESS`), documented in `.env.example` and `apps/workers/README.md`.

### 3.3 Jobs (INV-T7 – INV-T10)

- INV-T7 `document-issue` queue. The paid moment and each successful refund already publish outbox events; a minute sweep (same shape as `tax-record-sweep`) finds paid parcels without an invoice and succeeded refunds without a credit note and queues `document-issue` (jobId `doc-<kind>-<id>`, 5 attempts, exponential backoff 30 s), with the TX3 rule that a job failed over 1 h ago is removed and re-added.
- INV-T8 Two steps, each idempotent: (1) transaction: take number, insert row with snapshot; (2) render + upload, then set `pdf_key`. A retry after step 1 only re-renders.
- INV-T9 Issue `document_not_issued` (reconciliation issues list, `44`) when a paid parcel or a refund has no stored PDF 1 h after it was due **and its `document-issue` job has already run at least once** (a candidate queued for the first time, such as the pre-release backlog, never raises); resolved automatically when it appears. A credit note amount mismatch still raises at once.
- INV-T10 Credit note amounts follow the refund kind, the same split the tax reversal uses (`33` TX3): `payment.refund.reason = 'full'` → every invoice line, shipping and their tax, negated (reason `full_refund`); `'buyer_refused'` → the item lines and their tax only, shipping kept (reason `refused_at_door`). Return refunds (`47` RT3) → only the returned lines (their refunded items and tax), shipping only when it was refunded, and a positive "Return pickup" line on changed-mind (reason `return`). A refund on a parcel with no invoice yet waits until the invoice exists (the credit note always links to it). Its total must equal `payment.refund.amount_minor` (negated); a mismatch fails the job and raises `document_not_issued` with a note.
- INV-T10a `DomainEvent.PAYMENT_REFUNDED` payload gains `refundId` (expand only: older events without it still parse; the dispatcher then uses the parcel's latest succeeded refund).

### 3.4 Emails (INV-T11 – INV-T12)

- INV-T11 (corrected 2026-12-09) The three buyer emails are sent by the notification dispatcher (`apps/workers/src/notifications/notification-dispatch-processor.ts`, `transporter.sendMail`), not by the `mail-send` job. `apps/workers/src/orders/order-dispatch.ts` adds `_attachDocument: { kind: 'invoice', subOrderId } | { kind: 'credit_note', refundId, subOrderId }` to the payload of `buyer.parcel_picked_up.card`, `buyer.parcel_delivered` (cash parcels only) and `buyer.payment_refunded`. In the email branch the dispatcher reads the PDF with the workers storage `readBuffer(pdf_key)` and passes it as a nodemailer attachment (`<number>.pdf`, `application/pdf`). No PDF bytes go into Redis; `_attachDocument` is stripped from in-app and push payloads.
- INV-T12 Document not stored yet (no row, or `pdf_key` null) → in-app and push go now; the email is re-queued with a 1-minute delay (same re-add pattern as the quiet-hours deferral, payload `_docWaitSince` = first try time, jobId `<eventId>_<accountId>_doc_<n>`). After 15 minutes the email goes without the attachment (the order page still has the download) and a warn log is written. The per-channel `notification_delivery` row keeps a channel from being sent twice. Seller emails are unchanged.

### 3.5 Downloads and slip (INV-T13 – INV-T16)

- INV-T13 (corrected 2026-12-09) API: buyer `GET orders/v1/me/orders/:orderNumber/documents/:documentId/download`, seller `GET seller/v1/orders/:id/documents/:documentId/download` (`:id` = parcel), admin `GET admin/v1/orders/:id/documents/:documentId/download` (`:id` = order, admin order read permission). Each returns `{ data: { url } }`, a 5-minute signed link from `StorageService.createViewUrl(key, 300, '<number>.pdf')` — the same pattern as the `45` P5 statement downloads (`seller-own-payouts.controller.ts`); the client opens it with `window.location.assign`. Owner checks: buyer owns the order, seller owns the parcel; another owner's document is 404. A document without `pdf_key` is 409 `DOCUMENT_NOT_READY`.
- INV-T14 Order views gain `documents: [{ id, kind, number, issuedAt, ready }]` per parcel (contracts first).
- INV-T15 Slip: seller `GET seller/v1/orders/:subOrderId/packing-slip` (parcel confirmed or later, not cancelled) and admin the same under `admin/v1`; rendered on request as `application/pdf`, not stored, no prices. Since `50` SH2 both take `?boxId=` for one box of several.
- INV-T16 Seller business address: seller onboarding step and shop settings form (`VALIDATION-RULES` parity FE/BE), admin seller page read-only, audited change.

### 3.6 Backfill (INV-T17)

- INV-T17 (changed 2026-12-09, INV-D10) No script. The INV-T7 sweep has no start date, so every paid parcel without an invoice and every succeeded refund without a credit note is queued oldest first and issued through the same two steps; the `document-issue` worker runs with concurrency 1 so numbers follow the paid / refund time. `issuedAt` = issue time, the paid date shows separately. No emails (emails come only from the order events, INV2b). On review this ran on 2026-12-09 03:05 UTC: 21 invoices and 7 credit notes.

### 3.7 Testing rules (INV-T18)

- INV-T18 Numbering race test (parallel issues, no gaps, no duplicates); snapshot → PDF text check (pdf text extracted in tests); workers integration tests on a scratch DB only (export scratch `DATABASE_URL`, seeded `SEED_PROFILE=dev`).

## 4. Batches

Each batch is built, stopped, committed by the owner, refreshed on review and verified by Claude before the next one.

| Batch | Contents | Needs |
| --- | --- | --- |
| INV1 | Data and rendering: migration (INV-T1, T2, T4), contracts (snapshot, document view, seller business address), `@shopnetic/documents` renderers, seller business address in onboarding + shop settings + admin seller page. | — |
| INV2a | Issuing: snapshot builder, `document-issue` sweep + job (INV-T7, T8), numbering, credit notes (INV-T10, T10a), `document_not_issued` issue (INV-T9), platform legal env (INV-T6), backlog via the sweep (INV-T17). Brief: `tmp/agy-invoices/INV2a.md`; fix-up `tmp/agy-invoices/INV2a-fix.md`. | INV1 |
| INV2b | Email attachments and the 15-minute wait in the notification dispatcher (INV-T11, T12). Brief: `tmp/agy-invoices/INV2b.md`. | INV2a |
| INV3 | Reading: download endpoints (INV-T13), `documents` on buyer / seller / admin order views and pages (INV-T14), packing slip (INV-T15). Brief: `tmp/agy-invoices/INV3.md`. | INV2b |

Shared rules for Gemini: `tmp/agy-invoices/RULES.md`.

### INV3 as built (2026-12-09, built by Gemini)

- Contracts (`packages/contracts/src/documents.ts`, `orders.ts`, `seller-orders.ts`, `admin-orders.ts`, `error-codes.ts`): added `documentParcelStatusSchema` (`'none' | 'preparing' | 'issued'`), `documentDownloadSchema`, `documents` + `documentStatus` on `subOrderViewSchema`, `sellerOrderDetailSchema`, and `adminOrderParcelSchema`, plus `DOCUMENT_NOT_FOUND`, `DOCUMENT_NOT_READY`, and `PACKING_SLIP_NOT_AVAILABLE`.
- API (`apps/api/src/orders/order-documents.service.ts`, `orders.controller.ts`, `seller-orders.controller.ts`, `admin-orders.controller.ts`, `orders.module.ts`, and order mappers/services):
  - `loadForParcels` loads documents in one batched query across parcels (`invoice` first, then `credit_note` by `issuedAt`), returning `documentStatus` (`'none' | 'preparing' | 'issued'`).
  - Download endpoints (`GET /orders/v1/me/orders/:orderNumber/documents/:documentId/download`, `GET /seller/v1/orders/:id/documents/:documentId/download`, `GET /admin/v1/orders/:id/documents/:documentId/download`) enforce buyer/seller ownership or `Permission.ORDER_MANAGE`, return 404 on bad UUID / unowned / missing document, return 409 `DOCUMENT_NOT_READY` when `pdfKey` is null, and return a 5-minute signed URL with `filename="<number>.pdf"`.
  - Packing slip endpoints (`GET /seller/v1/orders/:id/packing-slip`, `GET /admin/v1/orders/:id/parcels/:subOrderId/packing-slip`) refuse `pending` / `cancelled` with 409 `PACKING_SLIP_NOT_AVAILABLE` and stream a fresh PDF (`packingSlipPdf`, no prices) on confirmed+ parcels.
- Storefront / Seller / Admin BFF & UI: added Storefront document download BFF proxy, Seller & Admin binary PDF packing-slip BFF pass-through proxies (`proxyBinaryWithBearer`), parcel `ParcelDocuments` components with preparing state, issued document list, Download PDF & Print packing slip buttons (spinners, double-click locks, 409/offline/error handling), verified via Vitest UI component tests (B1, B6, C1–C3, D1, D2, E1, E2, E5).

### INV2b as built (2026-12-09, built by Gemini)

- Carry-over from INV2a-fix review: `taxRecordWorker` in `apps/workers/src/main.ts` restored to `concurrency: 2` (only `documentIssueWorker` stays at `concurrency: 1`).
- `apps/workers/src/orders/order-dispatch.ts` + `notice-reader.ts` / `order-notices.ts`: adds `_attachDocument` to `buyer.parcel_picked_up.card` (`{ kind: 'invoice', subOrderId }`), `buyer.parcel_delivered` for COD parcels (`{ kind: 'invoice', subOrderId }`), and `buyer.payment_refunded` (`{ kind: 'credit_note', subOrderId, refundId }`, falling back to the parcel's latest succeeded refund `latestRefundId` when an older event omits `refundId`).
- `apps/workers/src/notifications/notification-dispatch-processor.ts` + `apps/workers/src/main.ts`: parses `_attachDocument` with `attachDocumentSchema`, looks up `orders.document` (invoice by `sub_order_id`, credit note by `refund_id`), reads PDF bytes via injected `storage.readBuffer(pdfKey)`, and passes `attachments: [{ filename: '<number>.pdf', content, contentType: 'application/pdf' }]` to `transporter.sendMail`. If the PDF is not ready yet and `now - _docWaitSince < 15 min`, marks email delivery `deferred` and re-adds with 60 s delay (`jobId: <eventId>_<accountId>_doc_<n>`, `_docWaitSince`, `_onlyChannel: 'email'`) so in-app/push do not repeat; after 15 minutes (or on storage read failure) sends without attachment and logs a warn. Strips `_attachDocument`, `_docWaitSince`, and `_onlyChannel` from in-app, push, and bell payloads.

### INV2a as built (2026-12-09, built by Gemini)

- Migration `20261225100000_invoices_inv2a_issue_kind` (expand only): `ALTER TYPE "payment"."ReconciliationIssueKind" ADD VALUE IF NOT EXISTS 'document_not_issued'`; Prisma `ReconciliationIssueKind`; `@shopnetic/contracts` `reconciliationIssueKindEnumSchema`; Admin reconciliation kind label (`Document not issued`), filter option, and hint (`apps/admin/messages/en/reconciliation.json`, `reconciliation-view.tsx`).
- Snapshot builder (`packages/payments/src/documents/snapshot.ts`): `buildInvoiceSnapshot` and `buildCreditNoteSnapshot` returning `documentSnapshotSchema.parse(...)`-validated snapshots:
  - Seller legal name + shop name; business address (`addressSource: 'business'`), else default warehouse (`'warehouse'`), else `null` (`'none'`).
  - Buyer shipping address with empty/anonymized fields replaced by `"—"` (INV-D13).
  - Item lines, discounts, net amounts, tax codes, and item/shipping tax split from `splitTax` (no tax recalculation); payment method (`card` brand/last4 from `SavedCard` matched by `paymentMethodRef`, else `null`; `cod`); `taxExempt` flag; platform legal block (`PLATFORM_LEGAL_NAME`, `PLATFORM_LEGAL_ADDRESS`, required in production with dev defaults in `apps/workers/src/config/env.ts`).
  - Credit notes: `full` negates all lines + shipping + tax (`reason: 'full_refund'`); `buyer_refused` negates item lines + item tax only, keeping shipping (`reason: 'refused_at_door'`); links `invoiceNumber`; throws `DocumentAmountMismatchError` if total differs from `-refund.amountMinor` (no row written).
- Issuing (`packages/payments/src/documents/issue.ts`): `issueDocument(ctx, target)` in two idempotent steps: (1) transaction allocates gap-free `orders.document_sequence` (`last_no + 1`), builds + parses snapshot, inserts `orders.document` (parallel unique violations roll back with no gap and reuse winner); (2) outside tx renders `documentPdf(snapshot, documentMessages.en)`, stores at `documents/invoices/<year>/<number>.pdf` or `documents/credit-notes/<year>/<number>.pdf`, sets `pdf_key`, and resolves any open `document_not_issued` issue (`resolved_at = now`, note appended `issued <number>`). Credit note on a parcel without an invoice issues the invoice first.
- Queues and sweep (`apps/workers/src/payments/document-issue-sweeper.ts`, wired in `apps/workers/src/main.ts`): `document-issue` (concurrency 1 so backlog numbering follows paid/refund order, 5 attempts, exponential backoff 30 s, `removeOnFail: { age: 3600 }`, `DocumentAmountMismatchError` wrapped in `UnrecoverableError`), `document-issue-sweep` every 1 min (`document-issue-sweep-every-1m`), jobId `doc-invoice-<subOrderId>` / `doc-credit_note-<refundId>`, removes failed jobs >= 1 h old and re-adds, raises `document_not_issued` via shared `upsertReconciliationIssue` only when due >= 1 h AND the job has already run at least once (`attemptsMade >= 1`).
- Event payload (`INV-T10a`): `DomainEvent.PAYMENT_REFUNDED` carries `refundId` (`packages/payments/src/operations/refund.ts`, `common.ts`); `apps/workers/src/orders/order-dispatch.ts` `refundedPayload` parses `refundId` optionally.
- INV2a-fix (2026-12-09): raise only after a job has run; worker concurrency 1.

### INV1 as built (2026-12-08, built by Claude)

- Migration `20261224100000_invoices_inv1` (expand only): `seller.seller.business_address` (jsonb, nullable); enum `orders."DocumentKind"`; `orders.document` with CHECK (credit notes carry `refund_id` + `invoice_id`, invoices neither), unique `number`, partial unique indexes `document_invoice_per_parcel_key` (sub_order_id where invoice) and `document_credit_note_per_refund_key` (refund_id where credit note), and trigger `document_guard` (no delete; only `pdf_key` may be set, once); `orders.document_sequence` (kind, year, last_no).
- `@shopnetic/contracts` `documents.ts`: `formatDocumentNumber`, `DOCUMENT_NUMBER_REGEX`, `documentSnapshotSchema` (v 1: seller with `addressSource`, buyer, platform, lines with signed amounts, shipping, totals, payment card/cod, exempt flag, credit note link and reason), `documentViewSchema`, `packingSlipSchema`. `seller.ts`: `sellerBusinessAddressSchema` (warehouse address shape + postal code check per country), `businessAddress` on the seller view, `registerSellerRequestSchema` (address required for self-registration and resubmission; admin create unchanged), `updateMyBusinessAddressRequestSchema`.
- `@shopnetic/i18n` `documentMessages` (invoice, credit note, slip wording).
- New package `@shopnetic/documents`: `documentPdf(snapshot, messages)` and `packingSlipPdf(slip, messages, printedAt)` with `pdfkit` 0.21.0; Letter, Helvetica, header row repeated on new pages, footer with the platform legal block and "Page n of m"; same snapshot → same bytes. Sample: `tmp/invoices/inv1/sample-invoice.pdf`.
- API: `POST seller/v1/register` and `resubmit` take `businessAddress` (required); new `PUT seller/v1/me/business-address` (`shop:manage`, conditional write on the seller's `updatedAt` → 409 `CONFLICT`, audit `seller.business_address_update`). The seller view parses the stored address (null when empty or invalid).
- Seller app: shared `BusinessAddressFields` + `validateBusinessAddress` (same schema as the API, one message per field); onboarding step 1 asks for it (address country follows the registration country until changed) and the review step shows it; shop settings has a "Business address" card (spinner, 409 banner with Reload, offline message); dashboard banner while it is empty, linking to `settings/shop#business-address`.
- Admin: the seller inspect window shows the address, or "Not provided — invoices use the default warehouse address".
- Not in INV1 (on purpose): issuing, numbering code, storage, emails (INV2); downloads, order page lists, slip endpoints, backfill (INV3). Seed sellers have no business address, so the dashboard banner shows for them.

### INV1 on review (2026-12-09)

Run on the review stack (seller 3011, admin 3012) with seed test accounts only. Evidence: `tmp/invoices/inv1/review/`.

- A1 onboarding (draft fixture seller, resubmission, not submitted): empty address gives one message per field; the address country follows the registration country (CN → US); the review step shows the address.
- A2 dashboard banner shows while the address is empty, links to the settings card, and is gone after saving; save shows the "saved" toast; DB row and audit `seller.business_address_update` written.
- A3 empty save gives one message per field; ZIP `ABC` for US is refused.
- A4 a save from a stale form (address changed in between) gives the 409 banner; Reload shows the newer address.
- A5 admin seller window shows the saved address, and "Not provided" for a seller without one.
- E0 network failure while online shows "Could not save"; offline (simulated in the page: `navigator.onLine` false + failed fetch) shows the offline message. Delay and 500 were covered on the local stack (review's `.env` and processes are not ours to change).
- Result: pass. Review data left behind: Apex Sellers now has a business address (100 Industrial Pkwy, Tacoma).

## 5. UI Tests Specification

### Group A — Seller business address (INV1)

- A0 Onboarding: the address country follows "Country of registration" until the seller picks another; the review step shows the full address.

- A1 New seller onboarding asks for the business address; required fields and limits match the API (empty, too long, bad ZIP).
- A2 Existing seller without an address sees the dashboard banner; "Add address" opens shop settings at the card; saving clears the banner; admin seller window shows the address.
- A3 Shop settings card: empty save shows one message per field; editing a field clears only its message; a bad postal code for the country is refused.
- A4 Two tabs: saving in the second after the first gives the conflict banner; Reload loads the fresh address.

### Group B — Invoice (INV2a, INV2b, INV3)

> Note (INV3): Storefront, Seller, and Admin parcel document lists, `"Invoice being prepared"`, Download PDF / Print packing slip buttons, spinners, 409 and offline errors are covered by automated UI component tests (`order-detail-view.test.tsx`, `seller/orders-view.test.tsx`, `admin/orders-view.test.tsx`) and API unit/HTTP tests (`order-documents.service.test.ts`, `order-documents.http.test.ts`). Full live E2E browser + MinIO + Mailpit verification runs on the review stack.

- B1 Card parcel picked up → buyer order page shows "Invoice being prepared", then the invoice number and Download; the PDF shows seller of record, facilitator tax line, lines with tax codes, totals, card brand + last 4.
- B2 "Picked up" email in Mailpit carries the invoice PDF.
- B3 COD parcel delivered → invoice issued then, "delivered" email carries it; payment method shows cash.
- B4 Parcel cancelled before pickup → no invoice anywhere.
- B5 Exempt buyer → "Tax exempt" note, zero tax.
- B6 Seller and admin order pages download the same file; another buyer's link is refused.
- B7 Two invoices in a row get consecutive numbers.
- B8 Anonymized buyer (INV-D13): the invoice row and PDF are unchanged; seller and admin still download it.

### Group C — Credit note (INV2a, INV2b, INV3)

- C1 Refused at the door → credit note for items + items tax, shipping kept; linked to the invoice; "refunded" email carries it.
- C2 Full refund (send-back) → credit note for everything incl. shipping.
- C3 Lost chargeback → no credit note; admin page shows the chargeback as before.

### Group D — Packing slip (INV3) and backlog (INV2a)

- D1 Seller prints the slip from a confirmed parcel: ship-to, items and quantities, no prices; the parcel code only once packed (before that no code line, file named by order number); not offered before confirm or on a cancelled parcel.
- D2 Admin prints the same slip.
- D3 Backlog: after deploy, parcels paid and refunds made before release get documents within minutes, numbered in paid-date order, no email sent, and no `document_not_issued` issue raised for them.

### Group E — Loading, Error & Network Resiliency

- E0 Delay on `me/business-address` → Save spinner, button disabled (no double save); injected 500 → "Could not save the address"; offline → offline message.
- E1 Delay on the download route → Download button spinner, no double click.
- E2 Injected 500 on download → localized error, page stays.
- E3 Storage down while issuing → job retries; after 1 h the `document_not_issued` issue appears; it resolves when the PDF is stored.
- E4 Email dispatch while the PDF is not ready → email waits, then goes with the attachment (or without it after 15 minutes).
- E5 Offline → `errors.offline` message on download.

## Changelog

- 2026-12-17 — `50` SH3: credit note for the refund of one box (reason `box_not_delivered`, only its items).
- 2026-12-14 — `47` RT4: invoices print "Paid with Shopnetic wallet" for the wallet share (`walletMinor` from `sub_order.wallet_paid_minor`) and credit notes "Refunded to Shopnetic wallet" (from `refund.wallet_part_minor`); a wallet-only parcel hides the card/COD line. A card parcel paid wholly by the wallet gets its invoice at pickup from a capture of 0 (its paid moment). Review pending.
- 2026-12-09 — INV3, INV3-fix and INV3-fix2 (slip blob URL revoked after 30 s) passed on review; phase Shipped. INV-D12 wording: parcel code only once packed.
- 2026-12-09 — INV3-fix built (omit `Parcel code` on packing slip before packing + fallback filename `packing-slip-<orderNumber>.pdf`, shared `triggerFileDownload` anchor helper in `@shopnetic/ui` replacing `window.open` so slow downloads aren't popup-blocked, `documentKindSchema.parse` replacing `as DocumentKind`). Review pending.
- 2026-12-09 — INV3 built (download endpoints + signed URLs, buyer/seller/admin `documents` & `documentStatus` on order views, Storefront/Seller/Admin BFF proxies and `ParcelDocuments` UI, Seller & Admin `packing-slip` PDF endpoints + buttons; B1/B6/C1–C3/D1/D2/E1/E2/E5 verified in unit/HTTP/UI tests). Review pending.
- 2026-12-09 — INV2b built (`_attachDocument` on `picked_up.card` / COD `delivered` / `payment_refunded`, email PDF attachments via `storage.readBuffer`, 60 s deferral up to 15 min wait, `taxRecordWorker` restored to concurrency 2). Review pending.
- 2026-12-09 — INV2a verified on review: pass, 28 documents issued for the existing paid parcels and refunds. Owner decision: the sweep is the backfill (INV-D10, INV-T17 changed, no script in INV3); `document_not_issued` raises only after a job has run (INV-T9); fix-up INV2a-fix (worker concurrency 1 for paid-date order). The 28 false issues raised and auto-resolved on review by the first sweep stay in the Resolved list.
- 2026-12-09 — INV2a built (snapshot builder, `issueDocument`, `document-issue` + 1m sweep, `document_not_issued` issue, `PAYMENT_REFUNDED.refundId`, `PLATFORM_LEGAL_*` env). Review pending.
- 2026-12-09 — INV2 split into INV2a (issuing) and INV2b (email attachments); Gemini (agy) builds INV2a, INV2b, INV3 (INV-D14). INV-D13: anonymize leaves invoices as issued. INV-T10, T11, T12, T13 corrected to the code (dispatcher sends the buyer emails; downloads follow the P5 statement pattern); INV-T10a added.

- 2026-12-09 — INV1 passed on review and marked Shipped (A1–A5, E0 network/offline; delay and 500 covered locally).

- 2026-12-08 — INV1 built (data, contracts, renderers, seller business address in onboarding / settings / admin). Review pending.
- 2026-12-08 — Plan written: owner decisions INV-D1–INV-D12, technical design INV-T1–INV-T18, batches INV1–INV3. Nothing built.
- 2026-12-11 — `47` RT3: credit note for return refunds (reason `return`, returned lines, "Return pickup" line) attached to `buyer.return_refunded`. Review pending.
