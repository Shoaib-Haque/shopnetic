# 13 — Payments & Payouts

Status: DRAFT
Related: `12-cart-checkout-orders.md`, `07-data-model.md`, `16-security.md`

> **2026-12-07:** Seller payouts are planned in `45-payouts.md` (weekly transfers, reserves, owed money, terms, statements). Where this file differs, `45` wins.

> **2026-12-02:** Stripe (test mode first) is planned in `44-stripe-payments.md`: one hold per parcel, saved cards, card fee per charge, webhooks, chargebacks, Connect Express onboarding, daily reconciliation. Where this file differs, `44` wins.

## 1. Model: platform-collected marketplace payments + escrow + double-entry ledger

The platform is the payment collector. Buyer pays the platform; platform holds
funds in **escrow**; on fulfilment the platform releases funds (minus commission
and fees) to the seller's **balance**; balances are paid out on a schedule.

Every movement is recorded as balanced **double-entry ledger** journals. Balances
are *derived from the ledger*, never computed ad hoc.

### Why escrow + ledger

- Buyer protection: seller is paid only after they ship/deliver.
- Dispute/refund handling has real funds to reverse.
- Auditable, reconcilable against the payment provider to the cent.
- Regulatory posture: clear record of custody.

## 2. Payment provider strategy

- **Abstraction first**: `PaymentProvider` interface (authorize, capture, refund,
  void, tokenize, webhook-verify, payout*) so we can support/switch providers and
  regions.
- **Prefer a provider with native marketplace/split support** (Stripe Connect,
  Adyen for Platforms, or a regional equivalent) — it handles KYC, split
  payouts, and compliance so we don't build money transmission ourselves.
  - If using Connect-style: much of escrow/payout is delegated; our ledger
    becomes a mirror/reconciliation layer + commission accounting.
  - If using a plain gateway: we operate escrow ourselves and need the ledger as
    the system of record + a payout rail (bank transfer API).
- **Region note**: provider choice depends on launch country (→ `22` open
  question). Design assumes "marketplace-capable provider", with the manual-escrow
  path as fallback.

## 3. Payment methods (per region / config)

Card (3DS2/SCA), wallets (Apple/Google Pay), bank redirect (region-specific),
Cash on Delivery (per seller + per region toggle; settled differently — no
gateway capture, collected on delivery, reconciled manually), store credit,
split (store credit + one other method). No raw PAN ever touches our servers —
tokenization / hosted fields / provider SDK only. PCI scope kept to SAQ-A.

## 4. Money flow (capture-on-ship variant — see `12` section 7)

> **2026-11-24:** `42` section 4 fixes the accounts and journals: capture at pickup, commission 10% of items, tax to the platform, shipping fee to the platform, escrow 7 days after delivery, COD cash accounts. Payouts wait for Stripe Connect.
>
> **2026-11-25:** the ledger is built (`packages/payments`, schema `ledger`). Where the sketch below differs, `42` section 4 and the code are right.

### 4.1 Commission Snapshot & Override Rule (OL-D15, plan/42 section 4)
- **Snapshot per sub-order**: Commission rate (`commission_bps`) and calculated minor units (`commission_minor`) are snapshotted onto each `orders.sub_order` row at order placement time inside the placement transaction.
- **Override rule**: Rate is resolved per seller:
  `commission_bps = seller.commission_override_bps ?? env.COMMISSION_DEFAULT_BPS`
  Where `env.COMMISSION_DEFAULT_BPS` defaults to `1000` (10.00%). An explicit override of `0` bps means `0%` commission (not the default).
- **Calculation formula**: Commission applies strictly to `items_subtotal_minor` (excluding shipping and tax), calculated using half-up integer rounding:
  `commission_minor = (items_subtotal_minor * BigInt(bps) + 5000n) / 10000n`

```
Order placed:
  authorize(payment_intent, grandTotal)        [provider]
  journal "authorization" (memo only, no balance move) or skip

Sub-order shipped:
  capture(amount = sub_order total)             [provider]
  journal "sale":
    debit  gateway_clearing        (net received)
    debit  platform_fees_expense   (provider fee)      -- if we absorb
    credit escrow:seller:{id}      (sub_order total)
  journal "commission_accrual":
    debit  escrow:seller:{id}      (commission)
    credit platform_revenue        (commission)

Delivered + review window passes, no dispute:
  journal "escrow_release":
    debit  escrow:seller:{id}      (remaining = total - commission - fees)
    credit seller_available:{id}
  (reserve % may be split into seller_reserve:{id})

Payout run:
  journal "payout":
    debit  seller_available:{id}
    credit bank_clearing
  provider/bank transfer executes; on confirm -> mark payout paid
  on failure -> reverse to seller_available, retry, alert
```

Refund reverses the relevant journals (escrow or seller_available or reserve →
buyer / store_credit), proportionally for partials and split payments.

## 5. Commission & fees

- **Commission**: default % (bps) set by Super Admin; per-category overrides;
  per-seller overrides; promotional rates. Snapshotted onto the sub-order at
  placement so later config changes don't rewrite history.
- **Payment processing fee**: pass-through or absorbed (config).
- **Optional fees**: shipping-label markup, listing fees, dispute fee on
  seller-fault chargebacks.
- All fees appear on seller statements and in the ledger.

## 6. Seller balances & payouts

| Balance bucket | Meaning |
|----------------|---------|
| `pending` | In escrow (captured, not yet released) |
| `available` | Released, payable next run |
| `on_hold` | Frozen for disputes/chargebacks/risk |
| `reserve` | Rolling reserve for new/high-risk sellers |

- **Payout schedule**: configurable (e.g. weekly, T+2 after delivery). Minimum
  payout threshold; carry remainder.
- **Payout run**: batch job → per-seller `payout` → provider/bank transfer →
  reconcile on webhook/statement → generate statement PDF.
- **Holds**: dispute open, chargeback, KYC re-verification, suspicious activity,
  Admin manual hold. Released by resolution or Admin.
- **Negative balance** (refund/chargeback after payout): recover from next
  payout; if persistent, collections flag + Admin action.
- Payout account changes → cool-off period + re-verification before next payout.

## 7. Webhooks (inbound)

- Verify signature; dedupe by provider event id; process idempotently; ack fast,
  work async.
- Handle: `payment.succeeded/failed`, `charge.captured`, `refund.updated`,
  `dispute.created/closed` (chargeback), `payout.paid/failed`,
  `account.updated` (seller KYC status for Connect-style).
- Out-of-order safe (state machine + version). Missing webhook → reconciliation
  job polls provider.
- Alert on webhook backlog / signature failures / unknown event types.

## 8. Reconciliation

- Daily job: provider balance & transaction report vs our ledger. Any mismatch →
  exception queue + alert, block payouts if variance > threshold.
- Month-end close: freeze period, generate platform P&L (commission revenue,
  fees, refunds, chargeback losses), seller statements, tax reports.
- Every ledger journal references its source (`ref_type`, `ref_id`) for traceability.

## 9. Refunds (money side; flow in `12` section 6)

- Source of funds priority: seller escrow → seller available → seller reserve →
  platform (last resort, flag seller).
- Destination: original payment method (via provider refund) or store credit
  (instant, ledger-only).
- Partial refunds allocate across lines, discounts, tax, shipping per policy.
- COD refunds: no gateway capture happened → refund via store credit or bank
  transfer to buyer; reconciled manually.

## 10. Fraud & risk (see `16`)

- Velocity checks (orders/cards/addresses per time), device fingerprinting,
  provider risk score, mismatched billing/shipping, high-risk BIN, first-order
  limits.
- Actions: step-up 3DS, manual review queue (Trust & Safety), delay capture,
  block.
- Seller-side risk: sudden GMV spike, many "item not received" disputes, listing
  scams → auto-hold payouts + review.

## 11. Compliance & data

- PCI DSS SAQ-A (no card data on our systems).
- Strong Customer Authentication / 3DS2 where mandated.
- KYC/AML delegated to provider where possible; store verification *status*, not
  raw documents (docs in provider or encrypted restricted bucket).
- Tax: seller is merchant of record; platform may have marketplace-facilitator
  obligations depending on jurisdiction (→ `22`).
- Store financial records for the legally required retention period even after
  account deletion (anonymize PII, keep transactional data).

## 12. Testing focus

- Ledger always balances (property test: every journal sums to zero; account
  balance = Σ entries).
- Capture/refund idempotency under duplicate webhooks.
- Partial capture + partial refund + split payment math.
- Payout failure → reversal → retry.
- Chargeback after payout → negative balance recovery.
- Provider outage → queue captures, degrade gracefully, no double charge.
- Reconciliation detects an injected discrepancy.

---

## 13. Master Architectural Blueprint & Future Commerce Differentiators Gap Analysis & Flagged Implementations

The following specifications from `plan/gemini/GEMINI_FUTURE_COMMERCE_DIFFERENTIATORS_2026_10_28.md` and `plan/38-future-commerce-differentiators.md` represent gaps in the current implementation of Payments, Escrow, and Ledger accounts. These are formally flagged for subsequent implementation phases:

1. **[FLAGGED - Missing Implementation] Crowdsourced Split-Pay Escrow Ledger & Multi-Party Settlements (Plan 38, Section 3.1)**:
   - *Current State*: Single payment authorization per checkout session.
   - *Specification*: Double-entry escrow ledger bucket (`escrow:group_split:{id}`) collecting individual fractional payments from multiple distinct cards/wallets. Supports milestone-based atomic conversion into active order funds upon 100% funding or automated multi-party ledger reversals on funding expiration.

2. **[FLAGGED - Missing Implementation] Trade-In Credit Deduction & Contingent Collateral Pre-Auth Hold (Plan 38, Section 3.4)**:
   - *Current State*: Tender types are limited to Gateway (Cards/Wallets/COD) and Store Credit.
   - *Specification*: Mixed tender where an AI-verified trade-in credit acts as an instant tender discount, paired with a contingent credit card pre-authorization hold for the equivalent amount. Hold is voided upon successful courier device exchange or captured if device handoff is omitted/rejected.

3. **[FLAGGED - Missing Implementation] Automated Price Drop Protection Wallet Credit & Promo Ledger (Plan 38, Section 3.6)**:
   - *Current State*: Refunds occur strictly in response to cancellations, returns, or dispute settlements.
   - *Specification*: Algorithmic post-delivery price variance monitoring. Automatically writes double-entry ledger entries (`debit: platform_promotions, credit: buyer_wallet`) when an identical SKU drops in price within 14 days of delivery, crediting the buyer's wallet without human intervention.

4. **[FLAGGED - Missing Implementation] Community Pickup Point Manager Commission Ledger (Plan 38, Section 3.3)**:
   - *Current State*: Payouts are restricted to third-party merchant seller accounts.
   - *Specification*: Micro-payout ledger for neighborhood Community Pickup Point Managers accruing basis-point commissions per parcel received, staged, and scanned out via buyer QR verification pass.

---

## Changelog

- 2026-12-02 — Stripe payments planned in `44` (decisions SP-D1–SP-D13); pointer added at the top.
- 2026-11-25 — OL-4b: a parcel that goes back starts its refund in the same transaction (`beginRefund`); a declined refund is asked again by an admin.
- 2026-11-25 — OL-2b: capture, void and refund (`packages/payments`, `PaymentOperationsService` in the API) in three steps with idempotency keys; `payment-settle-sweep` in the workers; the fake provider is stateless and shared. Nothing calls them yet (OL-3, OL-4).
- 2026-11-25 — OL-2a: ledger service in `packages/payments`: balanced append-only journals, idempotent per (type, ref), reversals for corrections, item tax of a refused parcel from the parcel total.
- 2026-11-24 — Batch OL-1a: Implemented commission snapshot per sub-order, seller override rule (seller.commission_override_bps ?? env.COMMISSION_DEFAULT_BPS), and half-up rounding calculation.
- 2026-11-24 — Ledger scope and rules approved in `42`.
- 2026-11-19 — Phase 14a: Implemented swappable `PaymentProvider` DI interface and `FakePaymentProvider` (refuses boot in production; simulates `pm_card_visa`, `pm_card_chargeDeclined`, `pm_card_insufficientFunds`, and synchronous `void()` on place-order failure rollback). Payment authorizations persisted to `payment.authorization` table. Stripe adapter deferred to Phase 14d.


