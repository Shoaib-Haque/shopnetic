# 35 — Reviews, Ratings, Community Q&A & Dispute Resolution

Status: Built (Batches 15a–15d); fixes from Claude's verification 2026-11-26 done (2026-11-27). Passed on review 2026-11-27: product report, seller pre-fill, 422 field errors. Review pending: writing and editing reviews, hide then edit, seller reply, Q&A, report suppress, the dispute flow  
Related: `04-features-buyer.md`, `05-features-seller.md`, `06-features-admin.md`, `07-data-model.md`, `12-cart-checkout-orders.md`, `13-payments-and-payouts.md`

---

## 1. Problem & Scope

Buyer trust and catalog integrity depend on authentic feedback and structured dispute resolution:
1. **Verified Buyer Reviews & Ratings**: Rich reviews with 1–5 star ratings, headline, detailed body, photo/video media attachments, verified-purchase badges, and helpfulness voting (`helpful_count`).
2. **Community Q&A**: Prospective buyers asking questions about products, answered by verified owners, sellers, or staff moderators.
3. **Fraud & Misinformation Reporting Center**: Buyer reporting channel to flag counterfeit listings, misleading specifications, policy violations, or suspicious merchant behavior directly to Service Admins.
4. **A-to-Z Dispute & Claim Management**: Formal mediation console for order issues (item not received, damaged in transit, materially different from listing) with evidence collection, messaging timeline, escrow hold freeze, and staff adjudication.

---

## 2. Core Architectural Invariants

1. **Verified Purchase Distinction (Owner Decision 2026-11-26)**:
   - Only verified buyers whose account possesses an order line for that product on a delivered sub-order (`orders.sub_order.status = 'delivered'`) can submit a product review (`is_verified_purchase = true`).
   - One review per product per buyer account (subsequent edits update the existing review, tracking `edited_at`).
   - Photos: only keys the buyer uploaded through `/reviews/v1/upload-url` (`reviews/{accountId}/…`) and that exist in storage. A `variantId` must belong to the product.
   - Public author name: first letter of the email and stars, never more of the email.
   - Seller reply: only the seller who sold that purchase (the review's order line belongs to one of its sub-orders). The catalog is shared, so an offer on the product is not enough. The seller's review list shows only those reviews.
   - *(Implementation note: Batch 15a landed the `review` schema including `review_vote`, `dispute_message`, `outbox`, and `catalog.product` `rating_avg`/`rating_count` columns via `20261129100000_review_disputes`.)*
2. **Review Aggregation & Denormalization**:
   - `Product.rating_average` (numeric 3,2) and `Product.rating_count` (integer) are asynchronously updated via outbox events (`catalog.review_published`) or transactional triggers.
   - Verified reviews carry higher statistical weight in search ranking and Buy Box calculations (`27-merchandising-and-ranking.md`).
3. **Automated Toxicity & Moderation Filter**:
   - Reviews and Q&A entries pass through automated content screening (profanity, external URLs, contact details, toxicity).
   - Flagged reviews enter the Service Admin moderation queue (`status = 'under_review'`); clean reviews publish immediately (`status = 'published'`).
   - A review hidden by staff stays hidden when its author edits it (the edit locks the review row).
   - `rating_avg` / `rating_count` are recalculated in the same transaction under a lock on the product row, so reviews written at the same time all count.
4. **Dispute Escrow Freezing**:
   - Opening an A-to-Z dispute (`dispute.case`) immediately freezes the seller's payout balance for that sub-order, placing the funds into `escrow_disputed` status until case resolution.
   - A dispute case enforces an automated seller response SLA (e.g. 72 hours). Failure to respond results in an automated default judgment in favor of the buyer with full refund.

---

**Questions and answers held by the text check, and their notices (owner, 2026-12-29, RV-26).** Built, review check open.

- A held text is hidden from buyers. The writer reads that staff check it first. Staff with `review:moderate` publish or
  hide it on the Customer Reviews page, view "Questions & answers"; of two decisions at once only the first counts.
- A new question rings the bell of the shops that sell the product, an answer the bell of the buyer who asked. No email.
  Several answers share one unread bell. Nothing rings for a held text before staff publish it, for one's own answer, or
  for a suspended shop. The bell holds the product title and ids, never what somebody wrote.
- UI tests: `Manual_UI_tests.txt` T667 to T671.

## 3. Data Model (`review` Schema)

```sql
CREATE SCHEMA IF NOT EXISTS review;

-- Product reviews & star ratings
CREATE TABLE review.product_review (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id              UUID NOT NULL,                      -- References catalog.product(id)
  variant_id              UUID,                               -- Optional variant purchased
  account_id              UUID NOT NULL,                      -- Author
  order_line_id           UUID,                               -- Proves verified purchase
  is_verified_purchase    BOOLEAN NOT NULL DEFAULT false,
  rating                  SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title                   VARCHAR(128) NOT NULL,
  body                    TEXT NOT NULL,
  helpful_count           INTEGER NOT NULL DEFAULT 0,
  unhelpful_count         INTEGER NOT NULL DEFAULT 0,
  status                  VARCHAR(32) NOT NULL DEFAULT 'published', -- 'published' | 'under_review' | 'hidden' | 'deleted'
  seller_response         TEXT,
  seller_responded_at     TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_product_reviewer UNIQUE (product_id, account_id)
);

-- Media attached to reviews (customer photos & unboxing videos)
CREATE TABLE review.review_media (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id               UUID NOT NULL REFERENCES review.product_review(id) ON DELETE CASCADE,
  media_type              VARCHAR(16) NOT NULL,               -- 'image' | 'video'
  media_url               TEXT NOT NULL,
  thumbnail_url           TEXT,
  sort_order              INTEGER NOT NULL DEFAULT 0,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Community Q&A questions
CREATE TABLE review.product_question (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id              UUID NOT NULL,
  account_id              UUID NOT NULL,
  question_text           TEXT NOT NULL,
  status                  VARCHAR(32) NOT NULL DEFAULT 'published',
  upvotes                 INTEGER NOT NULL DEFAULT 0,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Community Q&A answers
CREATE TABLE review.product_answer (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id             UUID NOT NULL REFERENCES review.product_question(id) ON DELETE CASCADE,
  account_id              UUID NOT NULL,
  author_type             VARCHAR(32) NOT NULL,               -- 'buyer' | 'seller' | 'staff'
  answer_text             TEXT NOT NULL,
  is_accepted             BOOLEAN NOT NULL DEFAULT false,
  upvotes                 INTEGER NOT NULL DEFAULT 0,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Buyer fraud, counterfeit & policy violation reports
CREATE TABLE review.misinformation_report (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_account_id     UUID NOT NULL,
  target_type             VARCHAR(32) NOT NULL,               -- 'product' | 'seller' | 'review'
  target_id               UUID NOT NULL,
  reason_category         VARCHAR(64) NOT NULL,               -- 'counterfeit' | 'misleading_specs' | 'offensive' | 'scam'
  evidence_text           TEXT,
  evidence_urls           TEXT[],
  status                  VARCHAR(32) NOT NULL DEFAULT 'pending', -- 'pending' | 'investigating' | 'actioned' | 'dismissed'
  reviewer_account_id     UUID,
  resolution_note         TEXT,
  action_taken            VARCHAR(64),                        -- 'listing_suppressed' | 'seller_warned' | 'none'
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Formal A-to-Z dispute resolution cases
CREATE TABLE review.dispute_case (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_number             VARCHAR(32) UNIQUE NOT NULL,        -- e.g. 'DISP-2026-00812'
  order_id                UUID NOT NULL,
  sub_order_id            UUID NOT NULL,
  buyer_account_id        UUID NOT NULL,
  seller_id               UUID NOT NULL,
  claim_reason            VARCHAR(64) NOT NULL,               -- new cases: 'not_received' only (47 RT-P3); older: 'damaged' | 'materially_different' | 'unauthorized'; 'return_rejected' (47 RT5)
  return_id               UUID UNIQUE,                        -- 47 RT5: the escalated return of a 'return_rejected' case
  disputed_amount_minor   BIGINT NOT NULL,
  status                  VARCHAR(32) NOT NULL DEFAULT 'opened', -- 'opened' | 'seller_response_pending' | 'under_review' | 'resolved_refund' | 'resolved_denied' | 'withdrawn'
  seller_deadline_at      TIMESTAMPTZ NOT NULL,               -- 72h SLA
  adjudicator_account_id  UUID,                               -- Staff member who resolved
  resolution_summary      TEXT,
  refund_transaction_id   UUID,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 4. A-to-Z Dispute State Machine

```mermaid
stateDiagram-v2
    [*] --> opened: Buyer Files Dispute
    opened --> seller_response_pending: Automated Notice to Seller (Freezes Escrow)
    seller_response_pending --> under_review: Seller Submits Evidence
    seller_response_pending --> resolved_refund: Seller Fails to Respond (72h SLA Breach)
    seller_response_pending --> under_review: 72h SLA Breach but no card refund possible
    under_review --> resolved_refund: Staff Grants Buyer Claim (Full/Partial Refund)
    under_review --> resolved_denied: Staff Denies Claim (Funds Released to Seller)
    opened --> withdrawn: Buyer Cancels Claim
    seller_response_pending --> withdrawn: Mutual Resolution
    resolved_refund --> [*]
    resolved_denied --> [*]
    withdrawn --> [*]
```

Who may open a dispute (owner decision 2026-11-26): only a delivered card parcel whose money is still held, that is within `ESCROW_RELEASE_DAYS` (7) of delivery, not yet released to the seller, and with no open case. Checked under the sub-order lock, so the escrow release cannot slip in between. Otherwise 409 `DISPUTE_NOT_ALLOWED` with `reason`: `not_delivered`, `not_card`, `window_closed`, `released`, `open` (`disputeRefusalSchema`). The buyer's parcel answer carries `canDispute`; the order page shows "Open A-to-Z Dispute" only then.

When the refund cannot be paid:
- 72 h SLA breach on a cash on delivery parcel, or any refusal from the payment side other than "another payment is running" (nothing captured, already released): the case goes to `under_review` with a staff message and audit `dispute.sla_escalated`, once. It is not retried every hour.
- Admin "Grant Claim & Refund Buyer" on a cash on delivery parcel: 409 `DISPUTE_NOT_ALLOWED` (`not_card`), the case stays open and the screen says to settle by hand, then deny with a note. (Before this, `beginRefund` returned nothing for cash on delivery and the case read "refunded" with no money moved.)

---

## 5. UI Tests Specification (Reviews & Disputes)

### Comprehensive Review, Q&A & Dispute Test Suite (Sorted & Grouped)

```
Group 1: Verified Buyer Review Submission & Media Upload
Group 2: Review Helpful Voting & Seller Public Response
Group 3: Community Q&A Interaction
Group 4: Fraud & Counterfeit Reporting Flow
Group 5: A-to-Z Dispute Case Management & Mediation Console
```

#### Group 1: Verified Buyer Review Submission & Media Upload

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Submit Verified Review with Images | `ReviewFormModal` | On delivered order item, click "Write a Product Review"; select 5 stars; enter title/body; upload 2 photos; submit. | Review saves; displays prominent green "Verified Purchase" badge and image thumbnails on PDP review section. | `tmp/reviews/01-verified-review-with-photos.png` |
| **1.3** | Edit a hidden review | `ReviewFormModal` | Staff hide a review; its author edits it. | Stays hidden, not on the PDP, rating count unchanged. | not run |
| **1.2** | Duplicate Review Blocked | `ReviewFormModal` | Attempt submitting second review on same product. | Button switches to "Edit your existing review"; form pre-fills previous submission; prevents duplicate row creation. | `tmp/reviews/02-edit-existing-review.png` |

#### Group 2: Review Helpful Voting & Seller Public Response

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Upvote Helpful Review | Review Card on PDP | Click "Helpful" button on customer review. | Increments `helpful_count` (+1); button highlights; persists vote preventing repeat clicks by same account. | `tmp/reviews/03-helpful-vote-incremented.png` |
| **2.3** | Other seller of the same product | Seller Portal Reviews | Second seller with an offer on the product opens Reviews. | The review is not listed; a reply by API gets 403. | not run |
| **2.2** | Seller Public Response | Seller Portal Reviews | Merchant submits reply: *"Thank you for your feedback!"*. | Reply appears indented beneath review with official "Seller Response" badge on public PDP. | `tmp/reviews/04-seller-review-reply.png` |

#### Group 3: Community Q&A Interaction

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Ask Question & Verified Owner Answer | PDP Q&A Section | Submit question: *"Is this dishwasher safe?"*; verified owner replies. | Question publishes; reply renders with "Verified Buyer" attribution tag. | `tmp/reviews/05-product-qa-thread.png` |

#### Group 4: Fraud & Counterfeit Reporting Flow

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | Report Counterfeit Listing | `ReportItemModal` | Click "Report this product"; select "Suspected Counterfeit"; provide photos/text; submit. | Report queued in Service Admin queue; confirmation alert displayed; product remains live pending investigation. | `tmp/reviews/06-fraud-report-submitted.png` |
| **4.2** | Suppress One Seller's Offers | Back Office Reports Queue | On a multi-seller product report, pick the reported seller, enter resolution note, click "Suppress Seller Offers". | Only that seller's offers become `suppressed` (buy box recalculated, search reindexed, audited); shared product and other sellers' offers stay `active`. | Integration test 2026-11-27 (`reports-disputes.integration.test.ts`), review pending |
| **4.3** | Field-Level Validation (422) | Review / Q&A / Report / Dispute Forms | Submit invalid/short text on buyer or seller form. | API returns HTTP 422 `VALIDATION_ERROR` with `fields[]`; UI shows localized per-field guidance. | Integration + unit tests 2026-11-27, review pending |

#### Group 5: A-to-Z Dispute Case Management & Mediation Console

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **5.1** | File Dispute & Verify Escrow Hold | Buyer Order Details | File dispute for "Item not received"; submit tracking inquiry. | Case `DISP-...` generated; sub-order escrow placed on hold; 72h countdown timer starts on seller portal. | `tmp/reviews/07-dispute-filed-escrow-hold.png` |
| **5.2** | Admin Adjudication & Refund | Back Office Dispute Console | Service Admin reviews evidence, clicks "Grant Claim & Refund Buyer". | Sub-order refund initiates via payment gateway; dispute transitions to `resolved_refund`; seller metrics penalized. | `tmp/reviews/08-dispute-adjudication-refund.png` |
| **5.3** | Who may dispute | Buyer Order Details | Look at a delivered card parcel (under 7 days), a COD parcel, a parcel on its way, one delivered 8+ days ago. | "Open A-to-Z Dispute" only on the first; an old page that still sends it gets the localized refusal. | not run |
| **5.4** | COD case cannot be refunded by card | Back Office Dispute Console | Grant refund on a cash on delivery case. | Message to settle by hand; case stays in the list. | not run |
| **5.5** | Only "Item not received" (47 RT-P3) | Buyer Order Details | Open the dispute dialog on a delivered card parcel. | Reason shown as "Item not received" only, with "Return or replace items" linking to the return form; an old client sending "damaged" gets 422. | Integration test 2026-12-14, review pending |
| **5.6** | Return case (47 RT5) | Back Office Dispute Console | Buyer escalated a rejected return; open the case. | Badge "Return rejected", return lines with buyer and seller evidence and photo links; no 72 h countdown; Grant refund refunds the rejected items through the return, Deny claim sends them back; audited. | Integration + component tests 2026-12-14, review pending |

---

## Changelog

- 2026-12-29 — Section 2: held questions and answers for staff, bell notices for questions and answers.
- 2026-12-15 — `plan/48` MS4: reports with target `message`: reasons `offensive` / `scam`, created only from the conversation (the general report endpoint refuses `message`), actions `message_warned`, `thread_locked`, `sender_restricted` (with a length), 409 when already resolved.
- 2026-12-15 — `48` MS0: `review.ReportTargetType` + `reportTargetTypeSchema` add `message` (migration `20270101100200`); `reviews.service.ts` and `qa.service.ts` now call the shared `screenUserText` module (`apps/api/src/common/text-screening.ts`) so spelled-out/obfuscated contact-detail tricks are also caught while keeping existing review/Q&A behaviour.

- 2026-12-14 — `47` RT5: new disputes accept only `not_received` (RT-P3; damaged / not as described go through returns, the dialog links there). New claim reason `return_rejected` with `dispute_case.return_id`: an escalated return opens as `under_review` with no seller SLA (the SLA sweeper skips it), the console shows the return lines with both sides' notes and signed photo links, and adjudication decides through the return (`decideReturnEscalation`) instead of a parcel refund. Status: Built, review pending.
- 2026-11-27 — Status header updated after the review-stack run: what passed and what is still review pending.
- 2026-11-27 — Verification leftovers (Claude): a product report takes its seller from the reported offer (a different `sellerId` from the client is ignored); without an offer, a `sellerId` is kept only if that seller has an offer on the product. Status: Built, review pending.
- 2026-11-27 — Batch 7 (verification leftovers): Fraud report `listing_suppressed` suppresses only the targeted seller's offers (pre-filled or chosen from sellers with offers on the product), recalculates buy box, enqueues `inventory.outbox` `offer.updated`, and audits, keeping the shared product and other sellers' offers live; Reviews, Q&A, reports, and disputes endpoints use `ZodBodyPipe` / 422 `VALIDATION_ERROR` with `fields[]` and localized storefront/seller/admin field error mapping; `DisputesAdminView` uses `@shopnetic/contracts` schemas (`adminDisputesListResponseSchema`, `adminReportsListResponseSchema`). Status: Built, review pending.

- 2026-11-26 — Fixes from Claude's verification (batch 2, disputes): disputes only for delivered card parcels while the money is held (`canDispute`, 409 `DISPUTE_NOT_ALLOWED` with reason); SLA breach without a possible card refund goes to an admin once instead of failing every hour; an admin card refund on a cash on delivery case is refused instead of closing it as refunded with no money moved.
- 2026-11-26 — Fixes from Claude's verification (batch 1): storefront review, Q&A, report and dispute BFF routes sent the body JSON-encoded twice, so every buyer write failed with 400; now parsed JSON. Hidden reviews stay hidden on edit. Rating recalculation locks the product row. Photos and variant are checked. Seller replies and the seller review list are limited to the seller of the purchase. Author name shows one letter.

