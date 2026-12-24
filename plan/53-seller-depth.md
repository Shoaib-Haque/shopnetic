# 53 — Seller depth (health, enforcement, sub-accounts, policies, traffic, digests)

Status: **Draft 2026-12-24.** Owner decisions SD-D1 to SD-D10 taken 2026-12-24; proposals SD-P1 to SD-P12 accepted 2026-12-24 when the owner said "start". SD0 in progress.
Roadmap: `21` Phase 2b #7. Builds on `05` sections 7, 8, 11.1, 11.5; `30` reports; `43` seller
management; `03` RBAC; `52` view and search capture.

Shorthand in this file: **SD-D** = owner decision, **SD-P** = Claude's proposal waiting for the
owner's OK, **SD-T** = technical decision taken by Claude, **SD0…SD6** = build batches.
**ODR** = order defect rate, **LSR** = late shipment rate, **CR** = cancellation rate (seller
cancels before shipping), **VTR** = valid tracking rate. **Parcel** = what one seller sends for one
order (a sub-order). **Owner** = the account that registered the shop. **Member** = a sub-account
added by the owner.

---

## 1. What exists today (checked 2026-12-24)

- Seller status `draft → in_review → approved / suspended / offboarding / closed`, reason and audit
  (`05` section 3, `43`). Suspended shop = 404, carts block its items, open parcels still go out.
- Offer status already has `suppressed`; Buy Box skips non-active offers.
- `seller.rating_avg / rating_count` (verified reviews, 12 months, `43` BM-D6); reply speed bucket
  (`48`).
- Eight seller permissions, all granted to the owner only (`packages/auth` `SELLER_PERMS`):
  fulfil orders, coupons, analytics, returns, messages, campaigns, shipments, digital.
- About 26 API places find "my shop" by `seller.account_id = signed-in account`. Sub-accounts need
  one shared "acting seller" lookup instead (SD-T1).
- View, search and rail events (`reco.product_view`, `reco.search_event`, `52` RC0), kept for the
  `52` retention period. Paid-date daily rollups for sales (`30`).
- Notification dispatch with preferences, email and bell (`15`); seller notices for orders, returns,
  messages, payouts, disputes, campaigns.
- CSV export on reports; no XLSX library in the repo yet.

## 2. Owner decisions

| # | Decision |
| --- | --- |
| SD-D1 | **Metrics and limits (Amazon-style):** ODR < 1% over 60 days, LSR < 4% over 30 days, CR < 2.5% over 7 days, VTR > 95% for carrier parcels. Return rate, reply time and rating are shown only, never enforced. |
| SD-D2 | **Semi-automatic ladder:** warning automatic; listings hidden automatically if still over the limit 14 days later; suspension only by staff from a "suggested" queue. |
| SD-D3 | **Team roles: fixed roles plus adjust.** The owner picks Manager, Orders & shipping, Catalog & stock, Finance or Support, then may tick permissions on or off per member. Payout details, Stripe, KYC, team and closing the shop stay owner-only. |
| SD-D4 | **Shop policies: structured fields plus own text** (handling time, warranty, return note, text up to 2,000 characters), shown on the shop and product page. Platform rules always win. |
| SD-D5 | **Minimum 10 parcels** in the window before a metric counts; below that "Not enough orders yet", no warning. |
| SD-D6 | **Traffic report: full funnel** per day and per product (views, visitors, add-to-cart, orders, conversion %) and top search terms, from the `52` logs. |
| SD-D7 | **Weekly digest only:** Monday email (last week's sales, health, to-do), with an on/off switch. No daily. |
| SD-D8 | **XLSX next to CSV everywhere:** every seller report and statement, and every admin report and list that already has CSV. |
| SD-D9 | **One appeal per action** (hidden listings or suspension; not warnings): text plus files, answered by staff in an admin queue, outcome by email. |
| SD-D10 | **Payouts held while suspended.** Open parcels, returns and disputes still settle; staff release after review, or it waits for the final payout at closing. |

## 3. Questions for the owner

| # | Question | Claude's proposal |
| --- | --- | --- |
| SD-Q1 | Which health metrics and limits? | ODR < 1% (60 days), LSR < 4% (30 days), CR < 2.5% (7 days), plus VTR > 95% for carrier parcels; shown, not enforced: return rate, reply time, rating. |
| SD-Q2 | How automatic is the ladder? | Warning and listing suppression automatic; suspension only by staff from a "suggested" queue. |
| SD-Q3 | Sub-account roles | Fixed roles (Manager, Orders & shipping, Catalog & stock, Finance, Support); the owner only picks a role. |
| SD-Q4 | Shop policies | Short structured policies (handling time, return note, warranty, own text up to 2,000 characters) shown on the shop and product page; they never override platform rules (14-day returns etc.). |
| SD-Q5 | Minimum orders before a metric counts | 10 parcels in the window; below that the metric shows "Not enough orders yet". |
| SD-Q6 | Traffic and conversion report | Views, visitors, add-to-cart, orders, conversion %, top search terms, per product and per day; from the `52` events. |
| SD-Q7 | Scheduled digests | Weekly email on Monday (sales, health, to-do), switch in seller preferences; daily optional. |
| SD-Q8 | XLSX export | XLSX next to CSV on every seller report and the admin seller list. |
| SD-Q9 | Appeals | A suppressed or suspended seller can send one appeal (text + files) per action; staff answer in an admin queue. |
| SD-Q10 | Payouts on suspension | Payouts held while suspended; released by staff after open parcels settle. |

## 4. Proposals (SD-P)

| # | Proposal | Why |
| --- | --- | --- |
| SD-P1 | **Metric rules.** ODR = parcels with a 1–2 star review, a buyer dispute (not withdrawn) or a chargeback, out of parcels ordered in the 60 days. LSR = parcels handed over after the handling deadline, out of parcels handed over in 30 days. CR = parcels cancelled by the seller (not buyer, staff or system), out of parcels placed in 7 days. VTR = carrier parcels with a first tracking scan within 48 h of the label. Digital parcels count for ODR and CR only. | Same meaning as Amazon's; uses data we already store. |
| SD-P2 | **Three levels per metric and overall:** Good, At risk (above 80% of the limit), Poor (over). The overall level is the worst one. | Gives a warning before the warning. |
| SD-P3 | **Ladder timing.** Poor → warning (email, bell, banner) and a 14-day clock. Still Poor on day 14 → all active offers hidden (`suppressed`, reason "Account health"); open parcels go on. Still Poor 14 days later → seller goes into the staff "Suggested suspension" queue. Back to Good for 7 days in a row → hidden offers come back on their own and the clock resets. | Clear dates the seller can see; only auto-hidden offers come back. |
| SD-P4 | **Appeals:** 20–2,000 characters, up to 5 files (PDF, JPG, PNG, 10 MB each, virus-checked like KYC). Staff accept (offers back, or reinstate) or reject with a note to the seller. | Reuses the KYC upload pipeline. |
| SD-P5 | **New seller permissions:** `seller:catalog:manage` (offers, stock, proposals, CSV, warehouses, volume prices), `seller:finance:read` (balance, statements, payouts read), `seller:policies:manage`, `seller:team:manage` (owner only). Role presets: Manager = all except owner-only; Orders & shipping = fulfil, shipments, returns; Catalog & stock = catalog, digital; Finance = finance, analytics; Support = messages, returns. | The eight existing permissions plus four new ones cover every seller page. |
| SD-P6 | **Team rules:** up to 10 members per shop; invite by email, valid 7 days; the invitee signs in or creates a buyer account with that email (verified); one shop per member account; an owner of a shop cannot be a member of another. Removing a member or changing their role ends their seller access at once. The owner sees a "Team activity" list (who did what). | Keeps one shop per account in the portal; access changes take effect at once. |
| SD-P7 | **Policy fields:** handling time (1–5 days, already on offers as default), warranty (none / 1–36 months / manufacturer), return note (500 characters, shown under the platform return rule), own text (2,000). Changes are versioned; the product page shows the version in force; staff can hide a policy text. | Fits the `42` OL-D11 cap of 5 handling days. |
| SD-P8 | **Traffic rules:** visitors = distinct anonymous ids; the seller's own and staff views do not count; add-to-cart from cart lines added; search terms shown only when 3 or more visitors used them; same retention as `52`. | No personal data, no tiny groups. |
| SD-P9 | **Digest timing:** Monday 09:00 New York time; only shops with at least one parcel or open task; owner and Manager receive it. | US launch. |
| SD-P10 | **Admin pages:** "Seller health" list (filter by level, sort by metric), a health card with 90-day chart on the seller page, "Suggested suspension" queue, "Appeals" queue. Read: Service Admin and up; act: Admin and Super Admin (new `seller:health:manage`). Every action audited. | Same staff split as `43`. |
| SD-P11 | **Held payouts:** the weekly run skips a suspended seller with the reason "Seller suspended"; "Release held payout" on the seller page (Admin, Super Admin, reason required, audited). | Fits the `45` run. |
| SD-P12 | **Seller notices:** at risk, warning, offers hidden, offers back, suggested for suspension (seller not told), appeal answer, team invite and removal; email locked for warning, hidden and suspension. | Matches `05` section 10. |


## 5. Technical decisions (SD-T)

- SD-T1 One acting-seller lookup: from the actor's seller-scoped grant (owner or member), used by
  every seller route; replaces the 26 `account_id` lookups. Regression tests on each seller area.
- SD-T2 Members are normal marketplace accounts (own email, password, sessions); a member grant is
  `scopeType: 'seller'` with the role's permission set. Owner-only actions (payout details, Stripe,
  KYC, team, close shop) stay with the owner.
- SD-T3 Metrics come from a nightly job into a per-seller daily table, not live queries.
- SD-T4 XLSX through one shared export helper (streamed workbook, new MIT library), used by every
  CSV endpoint so each report gets XLSX without its own code.
- SD-T5 Add-to-cart events: read from cart line creation; no new tracking.
- SD-T6 (SD0) A parcel the system cancels for being late (`cancel_reason = late`) counts as a seller
  cancel in CR: the seller caused it. A box the seller cancels after another box left also counts.
  Parcels that never became orders (`hold_expired`, `capture_failed`) and $0 replacement parcels
  are left out of every metric.
- SD-T7 (SD0) Windows end at the run time; ODR and CR count by placement time, LSR by hand-over
  time (`picked_up_at` against `ship_by`), VTR by label purchase between 30 days + 48 h and 48 h
  ago (voided labels left out). A review counts when it is 1–2 stars and published or under review.
- SD-T8 (SD0) Table `seller.health_day` (one row per seller per UTC day, counts only, kept 400 days);
  nightly job `seller-health` at 04:20 UTC; a rerun the same day replaces the row. Levels come from
  `@shopnetic/contracts` `seller-health.ts`, shared by job, API and portals.
- SD-T9 (SD0) Routes: `GET /seller/v1/health` (approved, suspended and offboarding owners) and
  `GET /admin/v1/sellers/:id/health` (`seller:approve`, same as the seller window). The admin card
  is read-only in SD0; actions and `seller:health:manage` come in SD1.

## 6. Batches (draft)

| Batch | Contents |
| --- | --- |
| SD0 | Metrics job and tables, seller "Account health" page, admin seller page card. |
| SD1 | Enforcement ladder: warnings, suppression, suggested suspension queue, appeals, notices. |
| SD2 | Shop policies: seller form, shop and product page display. |
| SD3 | Traffic and conversion report, search terms. |
| SD4 | Weekly digest; XLSX on every seller and admin CSV (SD-D8). |
| SD5 | Sub-accounts backend: acting-seller lookup (SD-T1), roles, invites, grants, audit. |
| SD6 | Sub-accounts UI (team page, invite accept, role-aware menus), wide regression. |

## 7. UI Tests Specification

Shorthand: **seller@** = seeded seller account; **admin window** = Admin → Sellers → open a seller.

### Group A — Account health (SD0)

- A1 Seller portal sidebar: "Account health" under Overview; opens `/en/health`.
- A2 Before the first nightly run: overall "Not enough orders yet", "Your first check runs tonight.", every metric "Not enough orders yet" with "—".
- A3 After a run (`pnpm --filter @shopnetic/workers exec node --env-file-if-exists=.env` job, or wait for 04:20 UTC): "Last checked <date>"; four cards (Order defect rate, Late shipment rate, Cancellation rate, Valid tracking rate) with rate, "N of M parcels…", limit and period; numbers match the DB counts.
- A4 A metric under 10 parcels shows "Not enough orders yet" and is ignored in the overall level.
- A5 Levels: a seller over a limit shows Poor (red); above 80% of the limit At risk (amber); else Good (green). The overall badge is the worst.
- A6 "For your information": return rate (30 days), seller rating with review count, reply time; they never change the overall level.
- A7 Chart "Last 90 days" shows defect, late and cancel lines; empty history shows "No history yet."
- A8 A suspended seller still sees "Account health" in the sidebar and can open the page; a seller in review cannot (redirect to the portal home).
- A9 Admin window: "Account health" card above Payouts with the level badge, four metric tiles ("N of M · at most X% · D days"), return rate line, "Last checked" date; chart when there are 2+ days.

### Loading, Error & Network Resiliency

- R-A1 Delay (`x-debug-delay` / `DEV_RESPONSE_DELAY_MS`) on `/seller/v1/health`: the seller page is server-rendered (waits); "Refresh" shows a spinner and is disabled; a double click sends one request.
- R-A2 Fault 500 on `/seller/v1/health` at first load: "We couldn't load your account health. Please try again." with "Try again"; after clearing the fault, Try again shows the data.
- R-A3 Offline then "Refresh": "You're offline. Check your connection and try again."; the last data stays on screen.
- R-A4 Admin card with delay: skeleton tiles; with 500: "Couldn't load account health." and "Try again"; offline: "You're offline. Check your connection."; a staff member without `seller:approve` cannot open the window (no card).

## 8. Change log

- 2026-12-24 — Draft with questions SD-Q1 to SD-Q10; owner answered (SD-D1 to SD-D10); proposals SD-P1 to SD-P12 added and accepted ("start").
- 2026-12-24 — SD0 built (not yet checked on review): migration `20270126100000_seller_health_day`, nightly `seller-health` job, `GET /seller/v1/health`, `GET /admin/v1/sellers/:id/health`, seller "Account health" page, admin "Account health" card; SD-T6 to SD-T9. Tests: contracts levels, job integration on a scratch DB, API HTTP guards and service, seller page, admin card.
