# 53 — Seller depth (health, enforcement, sub-accounts, policies, traffic, digests)

Status: **Draft 2026-12-24.** Owner decisions SD-D1 to SD-D10 taken 2026-12-24; proposals SD-P1 to SD-P12 accepted 2026-12-24 when the owner said "start". SD0 and SD1 built and checked on review 2026-12-24 (rows open: see change log); SD1-fix checked on review 2026-12-24. SD2 (shop policies) and SD2-fix checked on review 2026-12-24. SD3 (traffic report) built 2026-12-25, checked on review 2026-12-25 except the 04:40 UTC run on its own schedule. SD4 (weekly digest, Excel) and SD5 (team backend) built 2026-12-25, checked on review the same day (rows open: see change log); SD6 (team pages, menus by access, notices for members) built 2026-12-25, checked on review the same day (rows open: see change log).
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
| SD-D11 | **Conversion = units ÷ sessions** (Amazon "unit session %"): units ordered ÷ visits that viewed the product. (2026-12-24, SD3) |
| SD-D12 | **Opt-outs respected:** views are counted only for shoppers who allow activity history (`52` RC-P4); the report says real traffic may be a little higher. No extra counter. (2026-12-24, SD3) |
| SD-D13 | **Add-to-cart from the add event** (`cart.item_added`), not from cart lines, which are deleted when removed or bought. Replaces SD-T5. (2026-12-24, SD3) |
| SD-D14 | **Units by paid date**, from the same daily tables as Reports (`30`), so Traffic and Sales match. (2026-12-24, SD3) |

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
| SD-P13 | **Shared product pages (accepted 2026-12-24).** A view is stored per product, not per seller. Proposal: a product-page view counts for every seller with an active offer on that product that day ("views of the product page"); add-to-cart and units are only the seller's own, so unit session % shows how well that seller converts the page's traffic. | Needs no change to view capture. The alternative (credit only the Buy Box seller at view time) needs the capture to store the Buy Box seller. |


## 5. Technical decisions (SD-T)

- SD-T1 One acting-seller lookup: from the actor's seller-scoped grant (owner or member), used by
  every seller route; replaces the 26 `account_id` lookups. Regression tests on each seller area.
- SD-T2 Members are normal marketplace accounts (own email, password, sessions); a member grant is
  `scopeType: 'seller'` with the role's permission set. Owner-only actions (payout details, Stripe,
  KYC, team, close shop) stay with the owner.
- SD-T3 Metrics come from a nightly job into a per-seller daily table, not live queries.
- SD-T4 XLSX through one shared export helper (streamed workbook, new MIT library), used by every
  CSV endpoint so each report gets XLSX without its own code.
- SD-T5 ~~Add-to-cart events: read from cart line creation; no new tracking.~~ Replaced by SD-D13 (cart lines are deleted when removed or bought).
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
- SD-T10 (SD1) Recovery: a day at "Not enough orders" counts as a good day in the 7-day run, so a
  seller whose sales stop is not kept hidden for ever. An At risk day resets the run.
- SD-T11 (SD1) Tables `seller.health_case` (at most one open case per seller, partial unique index),
  `seller.health_hidden_offer` (the offers the case hid) and `seller.appeal`; `seller.suspended_at`.
  The ladder runs right after the nightly refresh in the same `seller-health` job, for approved
  sellers only; a suspended case is left to staff. Steps: `warning` → `offers_hidden` (day 14) →
  `suggested` (day 28, no seller notice) → `suspended` (staff only) → `closed`.
- SD-T12 (SD1) Bringing offers back restores only the offers the case hid that are still
  `suppressed` and not deleted (an offer the seller paused or deleted meanwhile stays as it is); the
  Buy Box is worked out again for each variant.
- SD-T13 (SD1) One appeal per action (SD-D9): the action key is the case id for hidden offers and
  `suspension:<suspended at>` for a suspension (unique per seller, kind and key, 409
  `SELLER_APPEAL_ALREADY_SENT`). A warning cannot be appealed. An answered appeal stays on the
  seller page for 30 days.
- SD-T14 (SD1) Appeal files go to private storage under `appeal/<seller id>/`; the API checks each
  file's size and its first bytes (PDF, JPEG, PNG). **Differs from SD-P4:** no virus scan, because
  KYC uploads have none either (only digital goods use ClamAV); adding ClamAV to both is a later
  change. Staff open a file through a 5-minute link; each open is audited.
- SD-T15 (SD1) Staff suspend through the normal seller status change (grant removed, case set to
  `suspended`, payout allowance reset). Reinstating brings the hidden offers back and closes the
  case (`reinstated`); closing a shop closes the case (`seller_closed`). "Keep watching" puts a
  suggested case back to `offers_hidden` with a new 14-day clock. "Bring offers back" closes the
  case (`staff_restored`). Edits use the case `updatedAt` (409 on a stale write).
- SD-T16 (SD1) Payouts: the weekly run already skipped suspended sellers (`seller_suspended`, `45`).
  New `pay_while_suspended` on the seller payout settings: "Release held payout" / "Hold payouts
  again" in the admin Payouts card (`payout:manage`, reason, audited); a new suspension resets it.
- SD-T17 (SD1) Routes: seller `GET /seller/v1/health/standing`, `POST /seller/v1/health/appeals/upload-url`,
  `POST /seller/v1/health/appeals`; admin `GET /admin/v1/seller-health` (tabs, sort, search),
  `GET /admin/v1/seller-health/sellers/:id`, `POST /admin/v1/seller-health/cases/:id/actions`,
  `GET /admin/v1/seller-appeals`, `GET /admin/v1/seller-appeals/:id/files/:index`,
  `POST /admin/v1/seller-appeals/:id/decide`, `POST /payments/payouts/sellers/:id/pay-while-suspended`
  and `stop-pay-while-suspended`. Read `seller:health:read` (Service Admin up), act
  `seller:health:manage` (Admin up).
- SD-T18 (SD2) Table `seller.shop_policy`: one row per version (`version` 1, 2, …, unique per
  seller); the highest version is the one in force. Saving writes a new version; a save that
  changes nothing writes none. Fields: `handling_days` 1–5, `warranty_kind` none / months /
  manufacturer with `warranty_months` 1–36 (months only), `return_note` up to 500 characters,
  `own_text` up to 2,000, `created_by`. Stale write: the request sends `expectedVersion` (0 when
  there is none yet); a mismatch is 409 `SHOP_POLICY_STALE`.
- SD-T19 (SD2) Return note and own text are plain text (line breaks kept, no links or markup) and
  go through the same contact-detail screening as messages (`screenUserText`): an email, phone,
  link or handle is 422 `CONTACT_DETAILS_NOT_ALLOWED` naming the field. Blank text is stored as
  null.
- SD-T20 (SD2) Staff hide: "Hide policy text" in the admin seller window hides the return note and
  own text of the version in force (reason 5–500 characters, audited); "Show again" undoes it. The
  structured fields stay visible. The seller sees "Shopnetic hid your text: <reason>" on the form;
  saving a new version shows the new text again. Read with `seller:approve` (the seller window),
  hide and show with `content:moderate`.
- SD-T21 (SD2) Handling time is the default for new offers: the seller offer form starts at the
  policy value. Existing offers and CSV rows keep their own value; the buyer's delivery date still
  comes from each offer.
- SD-T22 (SD2) Display: the shop page has a "Shop policies" section (`#policies`) with handling
  time, warranty, the platform return rule and, under it, the seller's return note and own text.
  The product page buy box gets a Warranty row and the return note under the platform return rule
  (physical items only), plus a "Shop policies" link. A shop with no saved policy shows nothing
  new. Shop and product page caches are 1 minute, so changes and hides show within about a minute. Platform rules always come first; the seller text is labelled as the seller's.
- SD-T23 (SD2) Routes: seller `GET` / `PUT /seller/v1/me/policy` (approved shops; members need
  `seller:policies:manage` since SD5); admin `GET /admin/v1/sellers/:id/policy`,
  `POST /admin/v1/sellers/:id/policy/hide` and `/show`. Order lines do not keep the policy
  version (later change if disputes need it).
- SD-T24 (SD3) Table `seller.traffic_day` (one row per day × seller × product, counts only, kept
  400 days): `views`, `sessions` (distinct visit ids with a view), `visitors` (distinct visitor ids),
  `search_views` (views with source `search`), `add_to_cart`. UTC days like `30`. A range total is
  the sum of daily rows (a shopper on two days counts twice, as in Amazon's session reports).
- SD-T25 (SD3) Nightly job `seller-traffic` at 04:40 UTC rolls up yesterday from `reco.product_view`
  (SD-P13 attribution) and `cart.outbox` `cart.item_added` rows (offer → seller, product); a rerun
  replaces the day. Views from a visitor linked to the shop's own account (owner; members too since SD5)
  do not count (SD-P8); staff never get a visitor. First run backfills the 180 days the raw tables
  still hold. Any future outbox clean-up must keep at least 2 days of `cart` rows.
- SD-T26 (SD3) Search terms: table `seller.traffic_term_30d` rebuilt nightly: for each seller, terms
  whose search was followed in the same visit by a search-sourced view of that seller's product;
  exact distinct visitors over the last 30 days; only terms with 3 or more visitors are stored
  (SD-P8). The report shows "Top search terms (last 30 days)", top 20 by visitors.
- SD-T27 (SD3) Units come from `report.daily_product` at read time (paid date, SD-D14). Unit session
  % = units ÷ sessions; "—" when sessions are 0.
- SD-T28 (SD3) Routes: `GET /seller/v1/reports/traffic?from&to` (tiles, per-day series, per-product
  table), `GET /seller/v1/reports/traffic/terms`, `GET /seller/v1/reports/traffic/export` (CSV;
  XLSX in SD4). Same guard and range limits as the other seller report tabs; members need `seller.analytics:read` (SD5).
- SD-T29 (SD3) Seller UI: a "Traffic" tab in Reports: tiles (sessions, page views, add-to-cart,
  units, unit session %), a daily chart, a product table (sessions, views, add-to-cart, units,
  unit session %, share from search) and the top terms list, with the note "Counts shoppers who
  allow activity history; real traffic may be a little higher." and "Updated daily (UTC)".
- SD-T30 (SD3, built) **Coverage.** Offers keep no status history, so a view counts for shops whose
  offer is active when the nightly job runs and existed on that day; the first run applies today's
  offers to all past days. The report returns the first and last counted day; unit session % uses
  only units of counted days (today's sales would otherwise raise it), and there is no "vs prev"
  when that period starts before counting began. A missed night is filled in by the next run.
- SD-T31 (SD3, built) A search-sourced view is credited to the last search before it in the same
  visit, not to every search of the visit. The owner's own adds to cart do not count either.
- SD-T32 (SD3, built) Changing tab or range in seller Reports updates the address with
  `history.replaceState`. `router.replace` did a full page load when offline and lost the page (all
  report tabs, found while building SD3).
- SD-T33 (SD4, built) **Excel.** Every CSV download route also takes `format=xlsx`; the shared helper
  `apps/api/src/common/table-export.ts` turns that route's own CSV into a workbook, so both files
  always hold the same rows. Library: `write-excel-file` (MIT, owner OK 2026-12-25), in `apps/api`
  only. A column becomes a number column only when every filled cell is a plain number and the
  heading does not name an id, code or name; everything else stays text, never a formula. Limit
  50,000 rows or 30 million characters: 422 `EXPORT_TOO_LARGE`, the CSV still works. Import
  templates stay CSV, because the import reads only CSV.
- SD-T34 (SD4, built) A monthly statement's Excel file is made from the stored CSV at each download
  and saved beside it, so old and rebuilt statements work without a backfill.
- SD-T35 (SD4, built) **Weekly digest.** Queue `seller-weekly-digest`, Mondays 09:00
  America/New_York. "Last week" is the last full Monday to Sunday in UTC, the days the reports use.
  Sent to approved shops with a paid parcel in that week or open work now: orders to confirm, orders
  to pack, returns to inspect, disputes to answer, buyer messages waiting. Event
  `seller.weekly_digest`: email only, on by default, switch in the seller's notification settings,
  text editable by staff as a template. The event id holds the shop and the week, so a rerun sends
  nothing twice. It goes to the shop's owner and, since SD5, to Managers who have the reports tick.
- SD-T36 (SD4, built) Two older faults fixed on the way. (1) The seller portal sent notification
  requests without a content type, so the API answered 422: saving preferences failed, and mark
  read, marketing opt-out and push subscribe use the same call. (2) The admin offers export never
  worked: `/offers/export` was read as an offer id, and no shop was sent. It now takes `productId`
  (staff only) and gives that product's offers from every shop.
- SD-T37 (SD5, built) **Storage.** `seller.member` (role, ticked permissions, removed rows kept for the
  activity list; one active row per account) and `seller.member_invite` (token stored as a hash; one
  open invite per shop and email). Migration `20270129100000_seller_team`, which also adds the four
  SD-P5 permissions to the Seller role.
- SD-T38 (SD5, built) **Member access is read on every request.** `ActorService` builds a shop-scoped
  grant from `seller.member`; nothing is written to `identity.grant`. So a changed tick or a removal
  works on the next request. Only the 12 keys in `SELLER_MEMBER_PERMISSIONS` can come from a member
  row. `seller:catalog:manage` also gives the older `offer:manage`, `inventory:manage` and
  `product:propose` for that shop.
- SD-T39 (SD5, built) **Acting-seller lookup** (SD-T1): `apps/api/src/seller/acting-seller.ts`.
  `ownSellerWhere` finds the shop, `assertMemberCan` checks a member's permission, `assertSellerOwner`
  refuses members (403 `SELLER_OWNER_ONLY`). A test fails when new code looks a shop up by account id
  alone.
- SD-T40 (SD5, built) **Which tick opens what.** Orders and packing slips: `seller.order:fulfil`
  (invoices also with `seller:finance:read`). Labels: `seller:shipments:manage`. Returns and disputes:
  `seller:returns:manage`. Messages, review replies and product questions: `seller:messages:reply`.
  Offers, stock, proposals, CSV, warehouses, volume prices: `seller:catalog:manage`. Digital goods:
  `seller:digital:manage`. Coupons, spend tiers, buy X get Y: `coupon.seller:manage`. Campaigns:
  `seller:campaigns:join`. Sales, products and traffic reports, catalog health, account health:
  `seller.analytics:read`. Money report, balance, payouts, statements: `seller:finance:read`. Policies:
  `seller:policies:manage`. Shop settings and appeals: `shop:manage`. Offer, category and warehouse
  lists are also readable with the digital, coupon, campaign or shipments tick (their forms pick from
  them). Owner only: Stripe, accepting the payout terms, KYC, team, the seller application.
- SD-T41 (SD5, built) **Shop status.** While a shop is suspended or offboarding, a member keeps only
  orders, labels, finance and account health, like its owner; so only the owner can appeal a
  suspension. The owner can still see the team and remove people, but not invite or change roles.
  Closing the shop ends the team.
- SD-T42 (SD5, built) **Routes.** Owner: `GET /seller/v1/team`, `GET /seller/v1/team/activity`,
  `POST /seller/v1/team/invites`, `POST .../invites/:id/resend`, `DELETE .../invites/:id`,
  `PATCH` / `DELETE /seller/v1/team/members/:id`. Invited person:
  `POST /seller/v1/team-invites/preview` (no sign-in) and `/accept`. `GET /seller/v1/me` gives
  `access` (role and ticks); a member does not get the owner's email, review note, commission,
  reserve or Stripe state. Open invites count toward the 10. A second invite to the same email
  replaces the first. An account that owns a shop is told so only when it accepts, not to the inviter.
- SD-T43 (SD5, built) **Team activity** lists audited shop actions, never values or IP addresses. A
  member is also a buyer, so sign-ins, addresses and their own orders are left out, and only actions
  while they were a member count. Hidden rows can make a page shorter than its limit.
- SD-T44 (SD5, built) **Messages and notices.** Live chat updates and "typing" reach the owner and
  every member with the messages tick; a messaging limit on the owner also stops members. Invite and
  removal are emails. Bell, push and order emails for members: SD-T45.

- SD-T45 (SD6, built; owner yes 2026-12-25, answers SD-Q11) **Notices for members.** Members also get the
  shop's bell, push and email notices for the areas they have ticked (new order: orders; new message:
  messages; payout: finance; and so on). Each member has their own notification settings. Notices
  about owner-only matters (Stripe, KYC, team) stay with the owner. One typed map in contracts says
  which tick each seller event needs; a test fails when a new seller event is missing from it. Each
  member gets a separate job, and access is checked again at send time (also after quiet hours). A
  suspended or offboarding shop follows SD-T41; suspended, banned or deletion-set accounts get
  nothing. The seller portal and the storefront bell each list and count only their own notices.
  A member's settings show only their events; the Monday email only for a Manager with the reports tick.
- SD-T46 (SD6, built) **Portal by access.** `features/common/access/seller-areas.ts` says which ticks
  open each area; menu, pages and buttons all read it. No access data means the owner. A page outside
  the ticks sends the person to the dashboard, also by direct address; bell links do the same.
  Parts of a page a member may not use are neither shown nor loaded (Stripe and payout terms on
  Balance, review tabs, chat polling, label and box buttons). The API stays the real guard.
- SD-T47 (SD6, built) **Team page** `/[locale]/settings/team`, owner only: members, open invites,
  invite, change access, send again, cancel, remove (asks first), activity with "Load more". While
  the shop is suspended it only shows the team and removes people or invites. If the server cannot
  read the team (expired access token), the page reads it itself.
- SD-T48 (SD6, built) **Invite page** `/[locale]/team-invite?token=…`: sign-in on the same page, so
  the token never goes into another address; the page sends no referrer, is not stored and not
  indexed; "Create an account" opens the storefront (`STOREFRONT_URL`) without the token.
- SD-T49 (SD6, fixes to SD5) Team activity missed offers, stock and warehouses (real action names are
  `offer.*`, `stock.*`, `warehouse.*`); now listed. `GET /seller/v1/me/policy` is also readable with
  the catalog tick (the offer form starts from the shop's handling time).

## 6. Batches (draft)

| Batch | Contents |
| --- | --- |
| SD0 | Metrics job and tables, seller "Account health" page, admin seller page card. |
| SD1 | Enforcement ladder: warnings, suppression, suggested suspension queue, appeals, notices. |
| SD2 | Shop policies: seller form, shop and product page display. |
| SD3 | Traffic and conversion report, search terms. |
| SD4 | Weekly digest; XLSX on every seller and admin CSV (SD-D8). |
| SD5 | Sub-accounts backend: acting-seller lookup (SD-T1), roles, invites, grants, audit. |
| SD6 | Sub-accounts UI (team page, invite accept, role-aware menus), notices for members (SD-T45), wide regression. |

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

### Group B — Enforcement ladder and appeals (SD1)

Setup for B: on review, give a test seller 10+ parcels with 2+ defects (1–2 star reviews or
disputes) and run the `seller-health` job; to move the clock, change the case's `opened_at` /
`hidden_at` back 14 days on the review DB and run the job again.

- B1 First Poor night: the seller gets the "Account health warning" email and bell; the Account health page shows a yellow-bordered box "Warning: account health is Poor" naming the metric and the hide date (14 days on). No appeal form.
- B2 At risk for the first time: bell "Account health at risk: … is close to its limit"; no box on the page.
- B3 Still Poor on day 14: all active offers become hidden (Offers page shows them suppressed, PDP no longer offers them, Buy Box moves to another seller); email and bell "N offers hidden"; the page box says "Your offers are hidden from buyers" with the count, plus "Appeal the hidden offers".
- B4 Appeal form: under 20 characters shows "Write at least 20 characters."; a .exe or a file over 10 MB is refused before upload; more than 5 files refused; "Send appeal" shows a spinner, a double click sends one appeal; after sending, "Waiting for an answer" and no form.
- B5 A second appeal for the same action (another tab, or API) gets "This appeal was already sent…".
- B6 Good (or not enough orders) for 7 days in a row: offers come back on their own; bell "Your offers are visible to buyers again"; the box is gone. An offer the seller paused while hidden stays paused.
- B7 Still Poor 14 days after hiding: the seller shows in admin Seller health under "Suspension suggested"; the seller is not told.
- B8 Admin Seller health (Service Admin): tabs with counts (All, Poor, At risk, Warned, Offers hidden, Suspension suggested), search by shop name, sort by worst metric; rates and step per row; no action buttons.
- B9 Admin (Admin role): "Keep watching" needs a reason of 5+ characters, sets the step back to "Offers hidden" with a new 14-day clock; "Bring offers back" ends the case and restores the offers; "Suspend seller" (red) suspends: seller portal shows "Your account is suspended" with "Appeal the suspension"; the seller's offers are hidden; audit log shows each action with the reason.
- B10 Admin Appeals: Open / Accepted / Not accepted tabs; each card shows the text, files ("Open proof.pdf" opens a 5-minute link, audited), Accept / Reject with a note to the seller. Accepting a hidden-offers appeal brings the offers back; accepting a suspension appeal reinstates the seller and brings the offers back; rejecting leaves things as they are. The seller sees the answer note and the bell "Your appeal was accepted" / "…was not accepted" (email always sent).
- B11 Admin seller window: the Account health card shows "Step: Offers hidden · N offers hidden" and "Open in Seller health".
- B12 Payouts card of a suspended seller: "Release held payout" (reason) makes the seller eligible again apart from other holds; the card shows "Paid while suspended: <reason>"; "Hold payouts again" takes it back; suspending again resets it.
- B13 Notification preferences (seller): the five new rows appear; warning, offers hidden and appeal answer emails cannot be turned off.

### Group C — Shop policies (SD2)

- C1 Seller Shop settings: a "Shop policies" card under Business address. No policy yet: handling "Ships within 1 day", warranty "No seller warranty", empty texts, no version line.
- C2 Save handling 3 days, warranty "Seller warranty (months)" 12, a return note and policy text: toast "Shop policies saved"; "Version 1, in force since <date>". Saving again with no change keeps Version 1; any change makes Version 2.
- C3 Warranty months: empty, 0, 37 or "abc" shows "Enter a whole number of months from 1 to 36." and nothing is sent. Choosing another warranty kind hides the months box.
- C4 Counters "N / 500 characters" and "N / 2000 characters"; typing stops at the limit.
- C5 An email, phone number, link or social handle in the return note or the policy text: the field turns red with "Remove emails, phone numbers, links and social handles…"; the other field stays normal; nothing is saved.
- C6 Two tabs: save in one, then save in the other: red box "Your shop policies were changed in another window. Reload and try again." with Reload; Reload shows the newer version.
- C7 Save button shows a spinner and is disabled while saving; a double click saves once (one new version).
- C8 New offer (My Offers → add offer): handling days starts at the policy value; editing an existing offer keeps its own value.
- C9 Storefront shop page: a "Shop policies" section under the products (`#policies`): "Usually ships within N days", warranty, Shopnetic's return rule first, then "Note from the seller:" and "More from the seller" with line breaks kept. A shop with no policy shows no section.
- C10 Product page buy box of that seller (physical item): Warranty row, "Note from the seller: …" under the return rule, "Shop policies" link to the shop section. Digital item: no warranty row and no note. Another seller with no policy: nothing new.
- C11 Admin seller window: "Shop policies" card above Payouts with version, handling and warranty, return note and policy text. "Hide text" needs a reason of 5+ characters; after hiding: "Text hidden" badge, "Hidden from buyers: <reason>", "Show again". Audit log shows `seller.policy_text_hidden` / `seller.policy_text_shown` with the reason, and `seller.policy_updated` for seller saves.
- C12 After hiding: the shop page and product page no longer show the note and text (handling and warranty stay); the seller's form shows "Shopnetic hid your return note and policy text from buyers: <reason>…". A new seller save shows the new text to buyers again.
- C13 Stale staff action: the seller saves while the admin window is open; "Hide text" then shows "The seller changed the policy in the meantime. The card was reloaded." in the dialog.

### Group D — Traffic and conversion (SD3)

- D1 Seller Reports has a "Traffic" tab next to Sales, Products and Money; it opens on the last 30 days with the same range picker.
- D2 Tiles: Sessions, Page views, Add to cart, Units ordered, Unit session %. Numbers match the sum of the product table; Units match the Products tab for the same range.
- D3 Daily chart: one point per counted UTC day for sessions and units; a day with no traffic shows 0, not a gap; today is not in the chart (counted next night).
- D4 Product table: one row per product with views in the range, sorted by sessions; Unit session % shows "—" when sessions are 0; a product with sales but no tracked views shows sessions 0 and "—".
- D5 A product shared with another seller (SD-P13): both sellers see the same sessions; each sees only their own add-to-cart and units.
- D6 The seller's own browsing of their product pages (signed in as the shop owner) does not raise the numbers the next day; a guest's views do.
- D7 A shopper with "Personalised suggestions" off: their views are not counted; the note "Counts shoppers who allow activity history…" is shown under the tiles.
- D8 Add to cart: an item added and then removed still counts once on that day; the same item added in two carts counts twice.
- D9 Top search terms (last 30 days): only terms used by 3 or more different shoppers who then viewed this seller's product; a term searched by 2 shoppers does not show. Empty: "Not enough searches yet."
- D10 Export CSV: one row per day × product with the same columns; the range is in the file name.
- D12 Open the last 90 days when counting started later: traffic tiles show "— vs prev", and the note names the first and last counted day.
- D11 New shop with no traffic: tiles show 0, chart flat, table empty state "No product views in this period."

### Group E — Excel downloads and weekly digest (SD4)

- E1 Seller Reports: "Excel" next to the CSV button on Sales, Products, Traffic and Money. The file opens in Excel or LibreOffice, has the same rows as the CSV, a bold header that stays on screen, and amounts that add up as numbers.
- E2 Seller statements (Balance page): "Excel" next to PDF and CSV; also works for a statement made before SD4.
- E3 Seller offers export and campaign results: "Excel" gives the same rows as the CSV; SKU and barcode columns keep their leading zeros.
- E4 Admin: "Excel" next to CSV on Reports (every tab), shipping costs, campaign results, seller statements and the product offers window (that product's offers from all shops, with a shop name column).
- E5 The import template is still CSV only.
- E6 Seller notification settings list "Weekly summary, Mondays (email only)", on by default, with an email switch only; the choice is kept after a reload.
- E7 Monday email: a shop with a sale last week or open work gets one email with last week's sales against the week before, the to-do list, account health and links; a shop with neither gets none; a shop with the switch off gets none.
- E8 Running the job twice in one week sends no second email.

### Group F — Team access (SD5 backend, SD6 pages)

- F1 The owner still opens every seller page as before (orders, returns, messages, reviews, offers, proposals, warehouses, volume prices, coupons, tiers, deals, campaigns, reports, balance, health, settings).
- F2 Invite by email: one email with the shop's name, the role and a link; a second invite to the same address makes the first link stop working.
- F3 Accept works only when signed in with the invited, verified email; an owner of a shop or a member of another shop is refused.
- F4 A member opens only the areas of their ticks; every other area is refused, also by direct address. Payout setup, KYC and team are refused for every member, Managers too.
- F5 A changed role works on the member's next click; a removed member loses the shop at once, gets an email and stays signed in as a buyer.
- F6 Team activity shows who did what, without the member's own shopping.
- F7 Monday email also reaches Managers; a new buyer message appears live for a member with the messages tick.
- F8 Team page: invite form checks the email (empty, the owner's own); a double click sends one invite; the role fills the ticks, changing them shows "Own access"; "Send again" makes the old link stop working; "Cancel invite" and "Remove" ask first.
- F9 Invite page: signed out (sign-in with the invited email filled in), right account (Accept → dashboard, no token in the address), wrong account, expired, used, invalid or missing link, account that already has a shop.
- F10 Each of the five roles sees only its own menu; every other page by direct address goes to the dashboard; no refused (403) calls in the background. Order page: "Message buyer" only with the messages tick; label and box buttons only with the shipments tick.
- F11 Two people change the same member: the second sees "Somebody changed this meanwhile…" with the fresh values and can save again.
- F12 Suspended shop: the owner can view and remove, not invite or change; an orders member sees only Orders.
- F13 A notice (bell, push, email) reaches the owner and the members with that tick, nobody else; the click opens the right page; buyer notices do not show in the seller bell.
- F14 Team page, access dialog and invite page in dark mode and at 375 px width: no sideways scroll.

### Loading, Error & Network Resiliency

- R-A1 Delay (`x-debug-delay` / `DEV_RESPONSE_DELAY_MS`) on `/seller/v1/health`: the seller page is server-rendered (waits); "Refresh" shows a spinner and is disabled; a double click sends one request.
- R-A2 Fault 500 on `/seller/v1/health` at first load: "We couldn't load your account health. Please try again." with "Try again"; after clearing the fault, Try again shows the data.
- R-A3 Offline then "Refresh": "You're offline. Check your connection and try again."; the last data stays on screen.
- R-A4 Admin card with delay: skeleton tiles; with 500: "Couldn't load account health." and "Try again"; offline: "You're offline. Check your connection."; a staff member without `seller:approve` cannot open the window (no card).
- R-B1 Delay on `/seller/v1/health/appeals`: "Send appeal" spinner, button disabled, one request on double click.
- R-B2 Fault 500 on the appeal: "Something went wrong on our side. Please try again."; text and files stay in the form. Offline: "You seem to be offline…".
- R-B3 Admin Seller health and Appeals with delay: skeleton rows; tab or sort change resets to skeleton at once (no stale rows); 500: list error with "Try again"; offline in the reason dialog: "You're offline. Check your connection." and the dialog stays open.
- R-B4 Stale write: two staff on the same case; the second gets "Someone changed this in the meantime. The list was reloaded."
- R-C1 Fault 500 on `GET /seller/v1/me/policy` at first load: the card shows "We couldn't load your shop policies. Please try again." with "Try again"; the rest of Shop settings works.
- R-C2 Fault 500 on save: toast "Could not save your shop policies. Please try again."; the typed values stay. Offline: "You appear to be offline…".
- R-C3 Admin card with delay: skeleton lines; 500: "Couldn't load the shop policies." with "Try again"; offline in the hide dialog: "You're offline. Check your connection." and the dialog stays open.
- R-D1 Delay on `/seller/v1/reports/traffic`: skeleton tiles, chart and table; changing the range resets to skeletons at once (no stale numbers).
- R-D2 Fault 500 (envelope, malformed, empty): "We couldn't load your traffic report. Please try again." with "Try again"; other tabs still work.
- R-D3 Offline on range change: "You appear to be offline. Check your connection and try again." with "Try again" in place of the numbers (same as the other tabs), the page itself stays; on export: the same text under the button.
- R-D4 Fault 500 on `/seller/v1/reports/traffic/terms` only: the report stays; the terms box shows "We couldn't load the search terms. Please try again." with "Try again".
- R-E1 Delay on a report export: the clicked button shows a spinner, both buttons are disabled, a double click sends one request.
- R-E2 Fault 500 on an export: the usual download error under the buttons; the report stays. Offline: "You appear to be offline…".
- R-E3 Over 50,000 rows as Excel: "Too many rows for Excel. Download the CSV or pick a shorter period."; the CSV of the same range works.
- R-F1 Delay on `/seller/v1/team`: activity skeleton; "Send invite" is disabled while sending; the invite page shows a skeleton until it loads.
- R-F2 Fault 500: team page "Something went wrong. Please try again." with "Try again" for team and activity; invite page "We could not open the invite" with "Try again"; both work after the fault is gone. A failed action keeps the page as it was.
- R-F3 Offline on remove or accept: "You are offline. Check your connection and try again."; the dialog or button stays for another try.

## 8. Change log

- 2026-12-24 — Draft with questions SD-Q1 to SD-Q10; owner answered (SD-D1 to SD-D10); proposals SD-P1 to SD-P12 added and accepted ("start").
- 2026-12-24 — SD0 built (not yet checked on review): migration `20270126100000_seller_health_day`, nightly `seller-health` job, `GET /seller/v1/health`, `GET /admin/v1/sellers/:id/health`, seller "Account health" page, admin "Account health" card; SD-T6 to SD-T9. Tests: contracts levels, job integration on a scratch DB, API HTTP guards and service, seller page, admin card.
- 2026-12-24 — SD1 built (not yet checked on review): migration `20270126110000_seller_health_ladder`, ladder in the `seller-health` job, offers hidden and brought back with Buy Box, five seller notices, appeals with private files, admin "Seller health" and "Appeals" pages, case card in the seller window, "Release held payout"; permissions `seller:health:read` and `seller:health:manage`; SD-T10 to SD-T17 (SD-T14 differs from SD-P4: no virus scan). Tests: ladder integration and case service integration on a scratch DB, dispatch, HTTP guards, payout allowance, seller standing panel, admin pages.
- 2026-12-24 — SD0 + SD1 checked on review. Pass: A1–A3, A5–A9 (A8 suspended only), B1, B3, B5–B13 (B10 accept paths only), R-B3, R-B4. Failed: B4 PDF proof (local storage sent `appeal/` keys to the product-image check, 415). Not run: A4 on its own, B2 (no seller near a limit), B4 over 10 MB and over 5 files, B10 reject, R-A1 to R-A4, R-B1, R-B2 (seller BFF does not pass debug headers; need `.env` flags).
- 2026-12-24 — SD1-fix built (not yet checked on review): local storage has its own `appeal/` branch (PDF, JPEG, PNG up to 10 MB, kept as sent, same check as the API); upload refused by storage shows the file words; suspended box says only staff end a suspension; warning and hidden-offers text agree with one or several metrics ("A and B are over their limits"), health emails use "Over the limit: …" and no "1 offers"; admin "End warning" on a warning case; list reloads after an action (tabs and counts); rates under 10 parcels show "—" in the admin list; shop name opens that seller's window (`?target=…&open=inspect`); "Release held payout" reason marked staff-only. Note: review's v1 email templates were seeded before this change and keep the old words until edited in the template CMS.
- 2026-12-24 — SD1-fix checked on review: PDF and fake PDF, plural warning, End warning, staff-only reason, "—" under 10 parcels, list reload, shop-name link, appeal reject path pass; PNG kept as sent checked by unit test only.
- 2026-12-24 — SD2 built (not yet checked on review): migration `20270127100000_seller_shop_policy`, versioned `seller.shop_policy`, seller "Shop policies" card in Shop settings, policy handling time as the new-offer default, shop page section and product page warranty / return note / link, admin seller window card with Hide text / Show again (`content:moderate`), contact-detail screening; SD-T18 to SD-T23. Handling time 1–5 days as SD-P7 (offers still allow 0). Tests: contracts, service integration on a scratch DB, seller card, storefront section and buy box, admin card. Groups C and R-C added.
- 2026-12-24 — SD2 checked on review. Pass: C1, C2 (no-change save writes no version), C3, C6, C7 (double click, one request), C8 (new offer starts at 4 days), C9, C10 (digital: no warranty or note), C11, C13, and Show again. C5: the API refuses an email with 422 on `policy.ownText`, but the seller form showed the general "Could not save" toast; the form read `fields` and the envelope uses `errors`. Fixed in main (SD2-fix), recheck pending. C12: the product page drops hidden text within its 1-minute cache; the shop page keeps the old version for up to 5 minutes plus one stale load (page cache `seller:<slug>`, nothing clears it; shop profile edits behave the same). Seen again: first Shop settings load after an idle tab failed (sweep LV-10). Not run: C4, R-C1 to R-C3.
- 2026-12-24 — SD2-fix: shop page cache lowered from 5 minutes to 1 minute (owner), same as the product page; a policy change or staff hide reaches the shop page within about a minute.
- 2026-12-24 — SD2-fix checked on review: C5 pass (email in the policy text marks that field with "Remove emails, phone numbers…", the return note stays normal); C12 pass (staff hide at 05:29:41, shop page without the text at 05:30:49, handling time and warranty still shown); text shown again afterwards. Still not run: C4, R-C1 to R-C3. LV-10 seen again on the first Shop settings load.
- 2026-12-24 — SD3 design: owner decisions SD-D11 to SD-D14 (unit session %, opt-outs respected, add-to-cart from the add event replacing SD-T5, units by paid date); SD-P13 (shared product pages) waiting for the owner; SD-T24 to SD-T29; UI tests Group D and R-D1 to R-D3. Not built.
- 2026-12-24 — SD-P13 accepted by the owner: a product-page view counts for every seller with an active offer on that product that day; add-to-cart and units stay each seller's own.
- 2026-12-25 — SD3 built (not yet checked on review): migration `20270128100000_seller_traffic`, nightly `seller-traffic` job, traffic, terms and CSV routes, "Traffic" tab; SD-T30 to SD-T32. Tests: job and report integration on a scratch DB, HTTP guards, seller tab. Clicked through in Chrome on main with a scratch DB and made-up traffic: D1, D2, D9, D10, D11, R-D1 to R-D3 pass (faults injected in the browser). Second round in main with real storefront visits on a scratch DB: D4 to D9, D12 and R-D4 pass (view times moved back one day so the nightly job could count them; D8 with two carts, one of them emptied again). Open: a run by the real 04:40 schedule on review.
- 2026-12-25 — SD4 built (not yet checked on review): Excel next to every CSV download in both portals, `seller-weekly-digest` job, `seller.weekly_digest` email with a switch; SD-T33 to SD-T35; UI tests Group E and R-E1 to R-E3. No migration. Two older faults fixed (SD-T36). Checked in Chrome on main with a scratch DB: E1 to E4, E6 to E8, R-E1 to R-E3 pass; the workbooks were compared cell by cell with their CSV files for the seller reports and offers. The admin shipping costs button was off (no labels in the test data), so only its download address was checked. Email sent by the job function to the local test inbox. Not run: E5, a run by the real Monday schedule.
- 2026-12-25 — SD5 built (not yet checked on review): migration `20270129100000_seller_team`, four seller permissions, member access read per request, one acting-seller lookup on every seller route, team and invite routes, team activity, invite and removal emails, Managers in the Monday email, members' own visits left out of traffic, live chat for members; SD-T37 to SD-T44, UI tests Group F, SD-Q11 opened. Tests on scratch databases: 24 seller areas × 12 ticks plus the owner, invites, limits under parallel requests, suspension, removal. Checked on main with a scratch database: F1 in Chrome; F2 to F6 over the live API (roles orders and finance; no team pages yet). Not run live: F7. The invite link opens a page that comes with SD6, so do not send real invites before it.
- 2026-12-25 — SD-Q11 answered by the owner: yes, members get notices for their own areas, built with SD6 (SD-T45).
- 2026-12-25 — Checked on review (commit `75cdf9b8`). **SD3:** the `seller-traffic` job run by hand through the review worker filled the past days; the Traffic tab shows them. Open: the 04:40 UTC run on its own schedule (the apps were off at that time). **SD4:** E1 and E3 (offers) through the API, same number of rows in CSV and Excel; E2 pass after the review statement files were rebuilt (the files were gone from the disk since 2026-12-08, so PDF and CSV failed too); E4 only the admin Sales tab; E5, E6 pass; E7 pass by a hand-started job (4 emails, one to a Manager; not looked at: a shop with neither sales nor open work); E8 pass. Open: E3 campaign results (the test shop has no campaign), the rest of E4, the Monday run on its schedule. **SD5:** F1 pass (19 pages, Stripe on); F2 pass except the second invite to the same address; F3 pass for the wrong account (shop owner and member of another shop: automated tests only); F4 pass (five roles × 21 areas, API); F5, F7 pass; F6 pass for team actions. Seen for SD6: a member's menu still shows every area, and the Balance page calls Stripe status for a Manager (403). Seen for the fix list: a statement whose file is gone answers 500 instead of a clear message.
- 2026-12-25 — SD6 built (not yet checked on review), no migration: notices for members, menus and pages by access, team page, invite page; SD-T45 to SD-T49, F8 to F14, R-F1 to R-F3. Checked in Chrome on main with a scratch database: F1, F4, F8 to F12, F14, R-F1 to R-F3 pass; F13 bell only (one notice written by hand; the sending to members is covered by integration tests). Not run live: a real push or email to a member, the label and box buttons (no carrier zone in the test data), F7. Wait for the review check before sending real invites.
- 2026-12-25 — SD6 checked on review (commit `19228bfa`, run at `c7f80999`). Pass: F1 (20 pages), F2 (one email on a double click, old link stops working), F4 and F10 (five roles, no refused calls), F5 (removal, with its email), F9 (sign-in on the page, accept, no token in the address or referrer), F13 (a real test order: bell and email reached the owner and the orders member; the click opened the order). Not run on review: F3, F7, F8 in full, F11, F12, F14, R-F1 to R-F3 (all but F7 passed on main), push, and the label and box buttons (no active carrier zone).
- 2026-12-28 — More rows checked on review (commit `87655967`). Pass: the 04:40 UTC traffic run on its own schedule (it filled 25 December; no visits on the 26th and 27th); E1–E4 for every admin report, shipping costs, product offers, campaign results (admin and seller) and an admin seller statement: same rows in CSV and Excel, amounts as numbers, fixed header; label and box buttons with a carrier order: a member without the shipping tick sees none of them and the API answers 403 for split, label, void and label file, with the tick the member sees them and voided a label; an orders member gets bell, email and push for a new and a cancelled order (Google accepted the push). Open: the push seen on screen and its click (`Manual_UI_tests.txt` T661), the Monday email on its own schedule (28 December, 14:00 UTC).
