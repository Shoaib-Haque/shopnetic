# Launch readiness (pre-launch testing and go-live sign-off)

Status: **Draft 2026-12-24.** Made from a generic e-commerce
pre-launch blueprint (removed 2026-12-24, copy in `tmp/_backups/`), cut down to what fits
Shopnetic and filled in with the launch risks of this codebase. Nothing here is signed off yet.
Builds on `19` (testing strategy), `20` (non-functional requirements), `21` (launch gate),
`16` (security), `17` (infrastructure), `18` (observability).

This file does not repeat those docs. It is the one list to tick before launch: every row in
section 6 needs an owner, a status and proof (a test run, a link or a screenshot in
`tmp/launch/`). A row only becomes **Done** after a real run, never from reading code.

Shorthand in this file: **LR-n** = a row in the sign-off table (section 6). **Live mode** = real
keys and real money. **Review** = the review stack used for live checks today. **Staging** =
the production-like environment that does not exist yet (`17` section 4).

---

## 1. Scope and what does not apply

Shopnetic launches US only, in USD, with Stripe cards and cash on delivery (`44`, `42`), Stripe
Tax as marketplace facilitator (`33`), own delivery staff plus one carrier (`50`).

Left out of the generic blueprint on purpose:

- Other payment methods (mobile wallets, BNPL): not offered.
- VAT and multi-currency: US only (`00` section 5, Deferred).
- ERP / CRM / external product feeds: none.
- Percentage canary (25 % → 50 % → 100 %): needs a traffic splitter we have not chosen. Go-live
  is a planned window with feature flags and a tested rollback (section 5).

## 2. Feature completeness gate

Launch waits for all of these (`21` Phase 2b, owner 2026-12-10):

- Seller depth `53`: SD0–SD6 built and checked on review 2026-12-25, a few rows open (weekly email, T661).
- Fraud rules engine `55`: FR0 and FR1 checked on review, FR2 and FR3 built 2026-12-29, review check open.
- The order of all remaining work is in `21`, "Order of work to launch".
- Sweep fixes from `tmp/claude_review_2026_12_23/` (owner 2026-12-24: after all features):
  F-001, F-002, F-009, LV-08, PAY-01/02, F-006, CAT-01/02, then the medium and low rows.
- Open by-hand rows in `Manual_UI_tests.txt` (for example T593 digital goods E2, section 31
  recommendations) and rows marked "not run" in each plan doc's UI Tests section.
- After SD5 (sub-accounts) changes every seller route: a wide regression of every seller area.

## 3. Test categories (what to run, for this codebase)

### 3.1 Functional, integration and regression

- The 12 journeys in `19` section 2, updated for features built since (returns `47`,
  messaging `48`, campaigns `49`, shipping and carrier labels `50`, digital goods `51`,
  payouts `45`, seller health `53`).
- The Playwright checkout suite in `19` section 2.1. **Not written yet.**
- Pricing: stacked and expired coupons, spend tiers, buy X get Y, volume prices, campaign
  prices, points, wallet, Stripe Tax lines, platform shipping price, rounding to the cent.
- Inventory: last unit bought by two buyers at once, hold expiry and release, partial shipments.
- Seller isolation (IDOR): one seller never sees another seller's orders, offers, messages,
  returns, statements, appeals or files. Rerun after SD5.
- Admin: each permission (`03`) on each page; Service Admin read-only where planned; audit
  rows for each staff action.

### 3.2 Money and data integrity

- Ledger: every journal sums to zero; seller balance equals its entries (`19` section 3).
- One full money path on live mode: card hold → capture at hand-over or label → escrow release
  → weekly payout to a live Connect account → monthly statement → refund → credit note.
- Cash on delivery: hand-in, owed money, payment outside Stripe.
- Chargeback on live mode: evidence flow, dispute fee, block on digital goods.
- Webhooks: late, duplicate and out-of-order (Stripe and carrier); nightly reconciliation clean.
- Crash in the middle of placement or capture: no lost or double order (`19` section 3, saga).

### 3.3 Performance and load

- k6 scripts for the mix and scenarios in `19` section 7 (browse/search, cart, checkout,
  flash sale on a few SKUs, soak). Scripts exist since 2026-12-24 in
  `Review_Test_2026-12-24/scripts/claude/k6/`; they ran on a copy of review, not on staging yet.
- The code-specific targets in `19` section 7: inline audit writes, Buy Box advisory lock on a
  hot variant, bulk CSV import queue depth.
- Volume: search and listing with a production-sized catalog in Meilisearch and Postgres.
- Storefront: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 on a throttled mid-range phone (`20`
  section 1); API p95 and error-rate targets from `20` section 1.
- Load tests run on staging only, with Stripe and the host told in advance.

### 3.4 Security and abuse

- OWASP Top 10 pass with ZAP baseline, plus one outside pen test (`21` hardening list).
- Price and quantity always set by the server; checkout ignores client totals.
- File uploads: every storage prefix checks real bytes (product media, KYC, messages,
  campaign banners, digital files with ClamAV, appeals since SD1-fix).
- Dev switches off in production: `DEV_AUTH_RELAXED`, `DEV_RATE_LIMIT_DISABLED`,
  `DEV_RESPONSE_DELAY_*`, `DEV_FAULT_*`, `x-debug-*` headers (the API already refuses some in
  production; prove it on the real build).
- Private files only through signed links: in development the API serves all of
  `public/uploads/` (KYC, appeals, messages, returns, digital files, invoices) to anyone
  (sweep LV-09, found 2026-12-24). Prove production does not mount it and that every private
  prefix needs a signed link.
- Seed data never in production: demo and fixture accounts with the shared dev password,
  fixture sellers, the bootstrap Super Admin. A new `ADMIN_BASE_PATH`.
- CSP and security headers on the three Next.js apps (only the API has `helmet()` today).
- Separate database role for the app with no rights to change ledger tables (`21` launch work).
- Secrets: no key in the repo or logs; gitleaks in CI.
- Abuse: card testing, coupon scraping, scalper bots on flash sales, return and chargeback
  abuse. Mostly covered by the fraud engine (section 2).

### 3.5 Reliability and recovery

- Restore a backup into a clean database and time it (`20` section 4: RTO / RPO).
- Roll back one release including a migration (expand-only migrations, `25`).
- Kill a worker during a job: BullMQ retries, no double effect; Redis persistence on, so
  queued jobs survive a restart.
- Nightly and hourly jobs run once only with two worker copies (health, payouts, sweepers,
  reconciliation, statements, report rollups).
- Outages: Stripe, carrier, email, Meilisearch, ClamAV down → clear messages, retries, orders
  not lost.

### 3.6 Devices, accessibility, SEO, analytics

- Chrome, Firefox, Safari, Edge; iOS Safari and Android Chrome on real phones; checkout with
  the Stripe card iframe and 3-D Secure.
- WCAG 2.2 AA with axe plus one screen reader pass (`21` launch work).
- SEO (`10`): sitemap, canonical, JSON-LD, Open Graph, 404s, noindex on filtered pages.
  Found 2026-12-24: `apps/storefront/src/app/robots.ts` disallows `/cart/`, `/checkout/`,
  `/account/` without the locale, so `/en/cart` is not matched; review/staging has no
  site-wide noindex switch.
- Analytics: first-party only today (`52` capture). A cookie banner is needed only if
  third-party analytics or ads are added; CCPA "Do not sell or share" wording either way.

## 4. Tooling to add

| Need | Today | Add |
| --- | --- | --- |
| E2E | none | Playwright: checkout suite (`19` section 2.1), then the `19` section 2 journeys |
| Load | k6 scripts (`Review_Test_2026-12-24/scripts/`), run on a copy of review | the same runs on staging |
| Errors | logs only | Sentry (or similar) for API, workers, three Next apps |
| CI | format, lint, typecheck, build, unit, integration, commitlint | gitleaks, dependency scan, ZAP baseline (nightly), Lighthouse CI and axe on key pages |
| Monitoring | none | dashboards and alerts from `18` (payment success, queue depth, job failures, p95) |

## 5. Production readiness and go-live

Switches still in test mode, each needs one real check:

- Stripe live keys, live webhooks, Connect live onboarding (cross-border check, `45`).
- Stripe Tax live with real registrations.
- Live carrier key and live label purchase.
- Production email: own domain with SPF, DKIM, DMARC (dev uses Gmail SMTP and lands in Spam).
- Web Push VAPID keys; realtime behind the production domain.
- ClamAV, Meilisearch (own key), Redis with persistence, object storage and CDN for uploads.

Hosting and operations (`17`, `18`): host and region, managed Postgres with point-in-time
recovery, WAF and DDoS protection, TLS everywhere, DNS, runbooks (`17` section 11), on-call.

Legal (`20` section 11): terms, privacy policy, seller agreement, returns policy and
acceptable use, versioned with re-accept; sales tax registrations; sanctions screening on
sellers and payout accounts.

Go-live order:

1. Freeze; full E2E and money checks on staging; backup taken and restore proven.
2. Deploy in a planned window; migrations with `prisma migrate deploy` only.
3. One real order with a real card, delivered, then refunded; one real payout to a test seller.
4. Watch error rate, p95, payment success and queue depth for the first days; rollback ready.

## 6. Sign-off table

Status values: **Open**, **In progress**, **Done** (proof linked), **Waived** (reason and who).

| Row | Item | Section | Owner | Status | Proof |
| --- | --- | --- | --- | --- | --- |
| LR-1 | Seller depth SD1-fix checked, SD2–SD6 built and checked | 2 | | In progress | |
| LR-2 | Fraud engine planned, built and checked | 2 | | In progress | |
| LR-3 | Sweep fixes (2026-12-23) done and checked | 2 | | In progress | |
| LR-4 | Open by-hand rows in `Manual_UI_tests.txt` closed | 2 | | Open | |
| LR-5 | Wide seller regression after SD5 | 2, 3.1 | | Open | |
| LR-6 | Playwright checkout suite in CI and green | 3.1, 4 | | Open | |
| LR-7 | `19` section 2 journeys (updated list) green | 3.1 | | Open | |
| LR-8 | Seller isolation / IDOR pass | 3.1, 3.4 | | Open | |
| LR-9 | Ledger and reconciliation clean on staging | 3.2 | | Open | |
| LR-10 | Full live-mode money path (order → payout → refund) | 3.2, 5 | | Open | |
| LR-11 | Chargeback flow on live mode | 3.2 | | Open | |
| LR-12 | k6 load, spike and soak at `20` targets | 3.3 | | Open | |
| LR-13 | Storefront speed (LCP, INP, CLS) on a mid-range phone | 3.3 | | Open | |
| LR-14 | ZAP baseline clean, outside pen test done | 3.4 | | Open | |
| LR-15 | Dev switches and seed data absent in production build; `SELLER_APP_URL` set (else links in seller emails lead to localhost); no private upload served without a signed link (LV-09); the S3 bucket is publicly readable only for `product`, `offer`, `reviews`, `campaign`, `slot`, `shop` and takes uploads from the three sites | 3.4 | | Open | |
| LR-16 | CSP and headers on storefront, seller, admin (headers built; content policy report-only until checked; https on all sites from day one because of HSTS) | 3.4 | | Open | |
| LR-17 | App database role without ledger change rights; it must still allow the workers to update `identity.audit_event` (RV-31) | 3.4 | | Open | |
| LR-18 | Backup restore drill timed | 3.5 | | Open | |
| LR-19 | Release and migration rollback rehearsed | 3.5 | | Open | |
| LR-20 | Jobs run once with two workers; Redis with `appendonly yes`, `appendfsync everysec`, `maxmemory-policy noeviction` and a disk volume; Meilisearch may open 65,536 files; `prisma migrate deploy` always before the new code | 3.5 | | Open | |
| LR-21 | Outage behaviour of Stripe, carrier, email, search, ClamAV | 3.5 | | Open | |
| LR-22 | Browsers and real phones, incl. 3-D Secure | 3.6 | | Open | |
| LR-23 | WCAG 2.2 AA (axe) and screen reader pass | 3.6 | | Open | |
| LR-24 | robots locale fix; staging noindex | 3.6 | | Open | |
| LR-25 | Sentry, dashboards, alerts, on-call | 4, 5 | | Open | |
| LR-26 | All live switches in section 5 checked | 5 | | Open | |
| LR-27 | Hosting, DNS, TLS, WAF, CDN, runbooks | 5 | | Open | |
| LR-28 | Legal documents and tax registrations | 5 | | Open | |
| LR-29 | Go-live: one real order and refund, one real payout | 5 | | Open | |

## 7. Change log

- 2026-12-24 — Draft from the generic blueprint: cut parts that do not apply (other payment
  methods, VAT, ERP, percentage canary), added Shopnetic gates (features, sweep, live switches,
  dev flags and seed data, seller isolation, jobs, robots finding), tooling gaps, sign-off
  rows LR-1 to LR-29.
- 2026-12-24 — Renamed from `54-launch-readiness.md` to `LAUNCH-READINESS.md` (a cross-cutting list like `FEATURE-INDEX.md`, not a numbered feature doc); the generic blueprint file removed.
- 2026-12-24 — Section 3.4 and LR-15: private uploads served without sign-in in development (sweep LV-09).
- 2026-12-29 — Out-of-date statements corrected (seller depth, fraud plan `55`, load scripts); LR-1 to LR-3 In progress. No row is Done.
- 2026-12-29 — LR-15 and LR-20 name the settings found while fixing RV-4, 146 and 151.
- 2026-12-29 — LR-15, LR-16 and LR-17: settings found while fixing RV-31, 42 and 43.
