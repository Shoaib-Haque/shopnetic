# 04 — Features: Guest & Buyer

Status: IN PROGRESS (Phase 0 Buyer Auth Built; PDP, Cart & Checkout in Phases 1–3)
Related: `03-users-and-rbac.md`, `11-search-and-catalog.md`, `12-cart-checkout-orders.md`, `10-seo-strategy.md`,
`26-catalog-options-variants-brands.md` (variant selection UX),
`27-merchandising-and-ranking.md` (home ordering, "also viewed"/"related"),
`28-page-loading-and-rendering.md` (progressive PDP, infinite scroll),
`29-cart-and-listing-change-alerts.md` (returning-buyer "your cart changed" notice)

> **Build progress:**
>
> - **Buyer Authentication & Session Management (Phase 0 — Built):** Self-service registration, Mailpit email verification link, login with Argon2id credentials, sliding HTTP-only refresh cookie (`sn_rt`) with rotation on use, session retrieval, and logout. Tested against `apps/storefront` BFF and `apps/api/src/identity`. See [`plan/03`](file:///var/www/html/idea/shopnetic/plan/03-users-and-rbac.md#ui-tests-specification).
> - **Storefront PDP, Discovery & Browse (Phase 1 — Planned):** Category faceted navigation, search query integration, Buy-Box winner default display, and variant picker.
> - **Cart, Checkout & Post-Purchase (Phases 2–3 — Planned):** Cart persistence, multi-seller checkout saga, payment tokenization, and order tracking. See `12-cart-checkout-orders.md`.

## Guest (unauthenticated)

| Feature | Notes / edge cases |
|---------|--------------------|
| Home / merchandised landing | SSR + ISR. Slots managed by Admin CMS. |
| Category browse | Faceted, paginated, SSR. Handle empty category, deep pagination limit. |
| Search | Typo tolerance, synonyms, "no results" with suggestions. Query logged for analytics. |
| Product detail page (PDP) | SSR, structured data. Shows all seller offers for the product ("other sellers"), default = buy-box winner. Out-of-stock, discontinued, single-offer, no-image states. |
| Seller storefront page | Public shop profile + that seller's catalog + rating. |
| Reviews & Q&A (read) | Paginated, sort by helpful/recent. |
| Local cart | Stored client-side + Redis by anon id (cookie). Survives navigation, not devices. Revalidated on view. |
| Price/stock display | Always live-checked before showing "add to cart". |
| Register / login | Email+password, OAuth (Google/Apple) optional, magic link optional. Rate-limited. |
| Guest checkout? | **Decision needed** (`22`). Leaning: require account at checkout, but make signup 1-step from cart. |

## Buyer (authenticated) — account

| Feature | Notes / edge cases |
|---------|--------------------|
| Profile | Name, email (verified change flow), phone (OTP), password change, delete/anonymize request. |
| Address book | Multiple addresses, default shipping/billing, validation, label ("Home"/"Work"). |
| Payment methods | Tokenized via gateway (no raw PAN stored). Set default. Remove. |
| Notification preferences | Per-channel (email/push/in-app) × per-event (order, promo, price-drop, messages). |
| Wishlist / save-for-later | Move to cart; notify on price drop or back-in-stock (opt-in). |
| Cart merge on login | Merge guest cart into account cart; de-dupe by SKU+seller; re-price; warn on conflicts. |
| Follow sellers | Feed of new products / promos from followed sellers. |

## Buyer — discovery & PDP extras

| Feature | Notes |
|---------|-------|
| Personalized rows | "Because you viewed", "Buy again", "Popular in {category}". Heuristic v1. |
| Recently viewed | Client + server backup. |
| Compare products | Up to N in a category. |
| Stock/threshold nudges | "Only 3 left", "Ships in 2 days". |

## Buyer — UX polish roadmap (owner, 2026-11-19)

**Phase 14.5 visual refresh** (closed 2026-11-24; order lifecycle comes next, then reviews). Full build spec: `40-storefront-visual-refresh.md` (tokens, page specs, batches, Group 16 UI tests). Tokens only, no new heavy libraries, CLS 0, `prefers-reduced-motion` respected:

| Feature | Notes |
|---------|-------|
| View Transitions | Product image morphs card → PDP and back; list ↔ detail. Instant when unsupported or reduced motion. |
| Optimistic UI | Add-to-cart, quantity change, save-for-later/wishlist update instantly (`useOptimistic`); rollback + toast on failure. |
| Rich type-ahead | Product thumbnails + price in suggestions, recent (local) + trending searches, ⌘K / "/" focuses search. |
| Mobile app feel | Sticky bottom add-to-cart bar on PDP, swipeable gallery with pinch-zoom, press-scale button feedback. Pull-to-refresh / bottom nav: owner call. |
| Micro-delights | Animated number roll on totals, (wishlist heart burst deferred to the wishlist phase — `40` D3), layout-matched shimmer skeletons, one-time subtle scroll-reveal on rails. |
| Carried over from 14b | Fly-to-cart, (quick-add deferred — needs `variantCount` in the index, `40` section 6.10), filter chips/results layout animation, sheet drag-to-close (rows 14.9, 14.10). |

**Later — each starts after its dependency** (detail in `09` section 5.1):

| Feature | Depends on |
|---------|-----------|
| Personal rails: recently viewed, "continue where you left off", personalised home rails | Event capture + candidate generators (`27`, `30`) |
| Trust UI: delivery-date estimate ("Get it by Thu"), low-stock chip, seller trust badges on cards | Shipping rate engine (`39`), seller health metrics (`05` section 11) |
| Visual order-tracking timeline | Order lifecycle, seller pack/ship (`12` section 4) |
| Installable PWA (manifest, offline shell, add-to-home-screen) | Phase 14.5 done, order pages stable (`28`) |

## Buyer — cart & checkout (full flow in `12`)

| Step | Notes / edge cases |
|------|--------------------|
| Cart review | Grouped by seller. Per-seller subtotal, shipping, promo. Remove/qty change re-prices. Stock/price-change banners. |
| Address selection | Pick or add. Serviceability check per seller (some sellers don't ship everywhere). |
| Shipping options | Per seller: standard/express/pickup with ETA + cost. |
| Coupons | Apply platform + seller coupons; show why one is rejected (min spend, expired, not eligible). Stacking rules enforced server-side. |
| Tax & fees | Computed server-side, shown as line items. |
| Payment | Card, wallet, COD (if enabled per region/seller), store credit, split (credit + card). |
| Place order | Idempotency key. Creates 1 order → N sub-orders. Reserves stock. Redirects to gateway if needed (3DS). |
| Confirmation | Order number, per-seller breakdown, ETA, invoice link, "track order" CTA. |
| Failure handling | Payment fail → cart preserved, stock reservation released, clear retry path. Partial capture never leaves an order half-paid (saga). |

## Buyer — orders & post-purchase

| Feature | Notes / edge cases |
|---------|--------------------|
| Order list & detail | Status timeline per sub-order. Parent order = rollup of children. |
| Track shipment | Courier tracking events surfaced via Shipping context webhooks. |
| Cancel | Allowed only before "packed/shipped". Partial cancel (per sub-order / per item). Triggers refund saga. |
| Return / refund request | Reason codes, photo upload, per-item. Seller/Service Admin review. RMA + return label. Refund to original method or store credit. |
| Reorder | Re-adds available items; flags unavailable ones. |
| Invoices | PDF per sub-order (seller is merchant of record) + platform receipt. |
| Dispute | Opens if seller unresponsive / return rejected. Escalates to Trust & Safety. |
| Review after delivery | Prompted post-delivery. One review per purchased product; editable for a window. Verified-purchase badge. |
| Rate seller | Separate from product review. Affects seller score / ranking. |

## Buyer — messaging & support

| Feature | Notes |
|---------|-------|
| Message a seller | Pre-sale question from PDP; post-sale from order. Threaded, attachments, real-time. |
| Escalate to platform | By reporting a message; staff do not join the chat (`48` MS-D9). |
| Report | Product, seller, review, or message → Trust & Safety queue. |
| Help center | Static + contextual articles. Contact form → ticket. |

## Cross-cutting buyer edge cases

- Item goes out of stock between cart and checkout → block that line, let rest proceed.
- Price increased since add-to-cart → show old/new, require explicit accept.
- Seller suspended after order placed, before fulfilment → auto-cancel that
  sub-order + refund; notify buyer; other sub-orders unaffected.
- Coupon becomes invalid between apply and pay → re-validate at "place order",
  recompute total, require re-confirm if changed.
- Buyer in region a seller can't ship to → serviceability check hides that
  seller's "add to cart" or blocks at address step with explanation.
- Double-submit "place order" → idempotency key returns the same order.
- Refund for a partially-used split payment → ledger splits refund proportionally.

---

### 8.1 Master Architectural Blueprint & Future Commerce Differentiators Gap Analysis & Flagged Implementations

The following specifications from `plan/gemini/GEMINI_FUTURE_COMMERCE_DIFFERENTIATORS_2026_10_28.md` and `plan/38-future-commerce-differentiators.md` represent gaps in the current implementation of Buyer-facing features:

1. **[FLAGGED - Missing Implementation] Automated Price Drop Protection & Store Credit Wallet (Plan 38, Section 3.6)**:
   - *Current State*: Buyers manually monitor prices; no automated price-matching refunds exist post-delivery.
   - *Specification*: 14-day post-delivery automated price monitoring. When an item drops in price, the delta is automatically credited to the buyer's platform wallet with a real-time notification.

2. **[FLAGGED - Missing Implementation] Crowdsourced Group Carts & Split-Payment Gifting Links (Plan 38, Section 3.1)**:
   - *Current State*: Carts are strictly single-buyer sessions.
   - *Specification*: Creating public split-pay registries (`/pay/split/:id`) for birthdays, weddings, or group gifts. Enables friends and family to contribute fractional payments into escrow until 100% funded.

3. **[FLAGGED - Missing Implementation] Community Drop-Points & Bulk Group Buys (Plan 38, Section 3.3)**:
   - *Current State*: Standard shipping destinations only.
   - *Specification*: Option to ship to a local "Community Pickup Point Manager", pooling neighborhood shipments to eliminate individual freight fees and unlock tiered wholesale discounts.

4. **[FLAGGED - Missing Implementation] Instant AI-Verified Trade-In Credit at Checkout (Plan 38, Section 3.4)**:
   - *Current State*: Standard checkout total calculation.
   - *Specification*: Phone diagnostic and camera appraisal prompt at checkout providing instant cart trade-in credit deductions, synchronized with simultaneous courier device collection.

---

## UI Tests Specification (Buyer Auth & Onboarding)

### Comprehensive Buyer Auth UI Test Suite (Sorted & Grouped)

Verified in `apps/storefront` (port 3000) against `apps/api` buyer identity services, JWT refresh rotation, and Mailpit local email delivery.

```
Group 1: Registration & Email Verification Lifecycle
Group 2: Authentication, Rotating Cookies & Session Management
Group 3: Unverified Account Security Guidance & Resend Cooldown
Group 4: Network, Loading & Resiliency Tests
```

---

#### Group 1: Registration & Email Verification Lifecycle

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Buyer Registration Form | Register page (`/register`) | Navigate to `/register`; fill Name, valid Email, and strong Password (≥8 chars). | Zod client validation passes; submits without leaking user existence (enumeration-safe response). | `tmp/storefront/auth/02-buyer-register.png` |
| **1.2** | Verification Email Notice | Verify email route | Follow post-registration redirect to `/verify-email?email=...`. | Displays email confirmation banner and resend email cooldown timer. | `tmp/storefront/auth/03-buyer-verify-email.png` |
| **1.3** | Email Verification Link | Verify email handler | Follow verification token link (`/verify-email?token=...`). | Token is consumed; account status transitions from `unverified` to `verified`; redirects to login with success banner. | `tmp/storefront/auth/03-buyer-verify-email.png` |

---

#### Group 2: Authentication, Rotating Cookies & Session Management

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Buyer Sign In | Login page (`/login`) | Enter verified email and password; submit form. | BFF issues HTTP-only `sn_rt` refresh cookie; redirects to home; top header strip displays "Signed in as [Name]". | `tmp/storefront/auth/01-buyer-login.png` |
| **2.2** | Refresh Token Rotation | BFF proxy | Wait for access token expiry; trigger interactive storefront action. | BFF seamlessly rotates refresh token family without prompting user to log in again. | `tmp/storefront/auth/01-buyer-login.png` |
| **2.3** | Buyer Sign Out | Header action | Click "Sign Out" in header strip. | Purges `sn_rt` cookie; revokes session in Redis; header resets to "Sign In / Register". | `tmp/storefront/auth/01-buyer-login.png` |

---

#### Group 3: Unverified Account Security Guidance & Resend Cooldown

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Unverified Account Login Attempt | Sign in guard | Attempt to log in with credentials of an unverified account. | Rejects sign-in; displays localized warning: *"Your email is not verified yet. Please check your inbox or resend verification email."* | `tmp/storefront/auth/01-buyer-login.png` |
| **3.2** | Resend Verification Email | Resend button | Click "Resend Verification Email" link. | Generates new verification token; sends email via Mailpit; starts 60s cooldown timer disabling spam clicks. | `tmp/storefront/auth/03-buyer-verify-email.png` |
| **3.3** | Sliding-Window Rate Limiting | RateLimitGuard | Submit 10 consecutive failed login requests rapidly. | Intercepts Redis sliding-window `429 TOO_MANY_REQUESTS`; displays localized retry delay guidance. | `tmp/storefront/auth/01-buyer-login.png` |

---

#### Group 4: Network, Loading & Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **4.1** | Form Submission Loading State | Inject 1500ms delay on `/auth/login`. | Submit button renders loading spinner and disables double submission (`aria-busy="true"`). | `tmp/storefront/auth/01-buyer-login.png` |
| **4.2** | Synthetic Server 500 Fault | Inject 500 on auth endpoint. | Displays localized error alert box without crashing frontend or exposing internal stack traces. | `tmp/storefront/auth/01-buyer-login.png` |
| **4.3** | Offline Disconnection Guidance | DevTools offline mode. | Displays connection guidance notification informing user to check network connectivity. | `tmp/storefront/auth/01-buyer-login.png` |

---

## UI Tests Specification (Storefront Discovery, Catalog Browsing & PDP)

### Comprehensive Storefront Discovery UI Test Suite (Sorted & Grouped)

Verified in `apps/storefront` (port 3000) against `apps/api` catalog & merchandising endpoints, Meilisearch indexed products, and `apps/search-indexer`.

```
Group 5: Storefront Home & Merchandising Rails
Group 5b: Header — Account Menu, Cart Entry, Mobile Navigation & Account Page
Group 6: Full-Text Search & Faceted Category Browsing
Group 6b: Header Search Autocomplete
Group 7: Product Detail Page (PDP), Buy-Box Card & Variant Picker
Group 8: Public Seller Storefront & Merchant Directory
Group 9: SEO Infrastructure, Dynamic Sitemap & Schema.org JSON-LD
Group 10: Network, Loading & Synthetic Fault Resiliency Tests
Group 11: Shopping Cart Page, Mini-Cart Drawer & PDP Buy Bar
```

---

#### Group 5: Storefront Home & Merchandising Rails

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **5.1** | Storefront Header (dark top bar) | Header (`/en`, every public page) | Visit `/en`. | Dark top bar shows logo (links home), department-scoped search (scope select "All departments" + root categories, query field with clear button, teal submit), and the account strip ("Hello, sign in / Account" for guests; greeting + Sign out when signed in). Strip shows a same-size pulse placeholder while the session loads (no header reflow). | `tmp/storefront/redesign/p1-01-home-hero-desktop.jpg` |
| **5.2** | Department Strip | Brand-colour nav under the top bar | Inspect strip; scroll it horizontally on a narrow screen. | Teal strip lists "All" (→ `/en/search`) then root categories in position order (→ `/en/c/<slug>`); scrolls horizontally without a page-level scrollbar. | `tmp/storefront/redesign/p1-01-home-hero-desktop.jpg` |
| **5.3** | Scoped Header Search | Search form | Pick a department in the scope select, type "tee", press Enter. | Navigates to `/en/search?q=tee&categoryPath=<slug>`; on the results page the field and scope stay pre-filled from the URL; Back re-syncs them. Works as a plain GET form without JS. | `tmp/storefront/redesign/p1-11-scoped-search-prefilled.jpg` |
| **5.4** | Hero Band | Hero (`/en`) | Inspect top of the home page. | Full-bleed teal gradient band with headline, tagline and a "Shop all products" CTA (→ `/en/search`). | `tmp/storefront/redesign/p1-01-home-hero-desktop.jpg` |
| **5.5** | Department Cards | "Shop by department" grid | Inspect the cards overlapping the hero's lower edge. | One card per root category (max 8, departments with sub-categories first), each with up to 4 sub-category tiles (→ `/en/c/<root>/<child>`) and a "Shop <department>" link; phones show the first 4 cards only. | `tmp/storefront/redesign/p1-01-home-hero-desktop.jpg`, `tmp/storefront/redesign/p1-05-home-mobile-390.jpg` |
| **5.6** | Merchandising Rails (carousel) | Trending / Top Deals / New Arrivals | Scroll to the rails; click the right arrow, then the left arrow. | Each rail is a white card with title, subtitle and "View all"; up to 8 product tiles in a horizontal carousel (swipe on touch). Right arrow pages forward; the left arrow fades in, the right arrow fades out at the end. A rail with no products renders nothing. | `tmp/storefront/redesign/p1-02-home-rails-desktop.jpg`, `tmp/storefront/redesign/p1-04-rail-after-next-arrow.jpg` |
| **5.7** | Product Tile | `ProductCard` | Inspect a tile. | Image (placeholder when none), brand, 2-line title, stars only when rated, split price (`$16⁹⁹` style), then "N offers from $X" (multiple sellers) or "Sold by <seller>"; "Out of stock" badge; "Currently unavailable" instead of a price when nothing is priced. Whole tile is one link to `/en/p/<slug>`. | `tmp/storefront/redesign/p1-02-home-rails-desktop.jpg` |
| **5.8** | Seller Band & Footer | Bottom of `/en` | Scroll to the bottom; click "Back to top". | "Sell on Shopnetic" band links to `SELLER_APP_URL`. Dark footer: "Back to top" bar (jumps to the page top), Shop / Make money with us / Let us help you columns (only real pages), logo + copyright. No links to the staff admin. | `tmp/storefront/redesign/p1-03-home-footer-desktop.jpg` |
| **5.9** | Brand Colour Parity | Storefront vs admin | Compare primary buttons/links on `/en` and in the admin panel. | Storefront, seller and admin all use teal `#21708D` from the shared `tokens.css`. | `tmp/storefront/redesign/p1-01-home-hero-desktop.jpg` |
| **5.10** | Sign-in / Register / Verify Layout | `/en/login`, `/en/register`, `/en/verify-email` | Open each page. | Form sits in a centered white card with the title; the switch link ("New to Shopnetic? Create an account") sits below the card. | `tmp/storefront/redesign/p1-08-login-card.jpg` |

---

#### Group 5b: Header — Account Menu, Cart Entry, Mobile Navigation & Account Page

Phase 10 (2026-11-18). Seed buyer `buyer@shopnetic.test`. The header stays a server component; the account menu, cart button and mobile drawer are client islands sharing one `/api/auth/session` read (`features/auth/session-store.ts`). The refresh cookie `sn_rt` is path-scoped to `/api/auth`, so per-viewer UI (header, `/account`) reads the session client-side — pages never receive it.

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **5b.1** | No flash of the wrong state | Any page, hard reload | Watch the right side of the dark header while the page loads. | A fixed-size skeleton chip until the session is known, then "Hello, sign in" or "Hello, {name}" — no layout shift, never the wrong state first. Server render is always the skeleton (pages stay cacheable). | `header-islands.test.tsx` |
| **5b.2** | Signed-out account menu | `/en/search?q=tee` | Click "Hello, sign in / Account ▾". | Menu with **Sign in** (primary) and "New customer? Create an account". Sign in links to `/en/login?next=<current path + query>`; focus moves into the menu; Esc closes and returns focus to the button. | `tmp/storefront/phase-10/p10-01-account-menu-signed-out.png` |
| **5b.3** | Sign in returns you where you were | From 5b.2 | Sign in as the seed buyer. | Lands back on `/en/search?q=tee` (not home); header reads "Hello, buyer". `next` only accepts a same-site path under the locale (no `//host`, `\`, other locale, or auth pages) — anything else goes home (`next-path.test.ts`). | live check |
| **5b.4** | Signed-in account menu | Any page, signed in | Open the account menu. | Email label, **Your account** → `/en/account`, **Orders** disabled with "soon", **Sign out**. | `tmp/storefront/phase-10/p10-02-account-menu-signed-in.png` |
| **5b.5** | Account page | `/en/account` | Open while signed in; then while signed out. | Signed in: "Signed in as {email}", Email verified / not verified, "Your orders" placeholder, Sign out. `robots: noindex, nofollow`. Signed out: skeleton, then redirect to `/en/login?next=/en/account`. | `tmp/storefront/phase-10/p10-03-account-page.jpg` |
| **5b.6** | Sign out everywhere at once | Account menu, drawer or `/account` | Click Sign out. | Button shows "Signing out…" (no double submit); every header island flips to "Hello, sign in" immediately; lands on `/en`; `/api/auth/session` returns no user. | live check |
| **5b.7** | Cart entry (pre-cart) | Header | Inspect the cart icon. | Non-interactive "Cart — coming soon" until Phase 12 passes `href` + `count`; wired version is a link with a polite live count, badge hidden at 0, `99+` above 99. | `header-islands.test.tsx` |
| **5b.8** | Mobile header (390px) | Any page at 390px | Inspect the top bar. | Hamburger · logo · account icon · cart, search row below; every target ≥ 44×44px; category strip scrolls with fade edges; no horizontal page scroll. | `tmp/storefront/phase-10/p10-04-mobile-header-390.png` |
| **5b.9** | Mobile drawer | 390px, tap ☰ | Open, Tab around, press Esc. | Left drawer: greeting, account links (or Sign in / Create account), Shop by category (long names truncate), Help (Sell on Shopnetic, Sign out). Focus trapped inside; Esc closes and focus returns to ☰; every link closes the drawer. | `tmp/storefront/phase-10/p10-05-mobile-drawer-390.png` |
| **5b.10** | Footer | Any page | Inspect the bottom band. | "English · USD"; Privacy notice / Conditions of use shown as text "(coming soon)" — no dead links; "Your account" → `/en/account`. | `tmp/storefront/phase-10/p10-03-account-page.jpg` |

---

#### Group 6: Full-Text Search & Faceted Category Browsing

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **6.1** | Search Results, One Card per Product | `/en/search?q=tee` | Search "tee" from the header. | Heading "Results for “tee”", "1 result"; the product appears once even though it has several variants (API `distinct` on `productId`). | `tmp/storefront/redesign/p2-02-search-all-deduped.jpg` |
| **6.2** | Facet Sidebar | Search / category sidebar (`lg`+) | Inspect the sidebar. | Department (root categories with counts on search; parent ‹ / current / children on category), Availability ("In stock only"), Brands (display names + counts, first 8, "See N more"), Price (min/max with currency symbol + Go). Every facet is a real link (`rel="nofollow"`) — works without JS. | `tmp/storefront/redesign/p2-04-category-fashion.jpg` |
| **6.3** | Multi-Brand Filter (OR) | Brands facet | Tick Bose, then tick Nike. | URL `?brand=bose&brand=nike`; both stay listed and ticked (brand counts ignore the brand filter itself); results show both brands; chips "Bose ×", "Nike ×". | `tmp/storefront/redesign/p2-03-multi-brand-filter.jpg` |
| **6.4** | Price Filter | Price form | Enter Min 15, Max 100, press Enter. | URL adds `minPrice=15&maxPrice=100` (major units) keeping other filters; chip "$15 – $100"; a selected brand excluded by price stays ticked with (0) and its real name. Reversed min/max is swapped. | `tmp/storefront/redesign/p2-07-price-and-brands-chips.jpg` |
| **6.5** | Active Filter Chips | Chip row above the grid | Click one chip's ×, then "Clear all filters". | × removes only that filter (back to page 1); "Clear all filters" keeps the query and sort. | `tmp/storefront/redesign/p2-07-price-and-brands-chips.jpg` |
| **6.6** | Sort | Sort select | Choose each option (Featured, Price low→high, Price high→low, Newest, Best selling). | URL `sortBy=…` with filters kept, page reset to 1; every option returns results (Price high→low previously failed silently). | `tmp/storefront/redesign/p2-09-sort-price-desc.jpg` |
| **6.7** | Numbered Pagination | Pagination nav | Open a listing with > 24 products; click page 2, Next, Previous. | Real `<a href>` links, current page `aria-current`, gaps as "…"; every link keeps filters + sort. `?page=` beyond the last page shows "There are no more results on this page" + "Back to page 1" (not "no matching products"). | `tmp/storefront/redesign/p2-06-page-past-end.png` |
| **6.8** | Category Page | `/en/c/fashion` | Open a category. | Breadcrumbs "Home › Fashion", title, department tree (‹ Any department / **Fashion** / Men's Clothing (1)), category-scoped results. | `tmp/storefront/redesign/p2-04-category-fashion.jpg` |
| **6.9** | Category Path Redirect | `/en/c/t-shirts`, `/en/c/fashion/t-shirts?brand=nike` | Open a leaf-only or wrong-parent path. | 308 to `/en/c/fashion/mens-clothing/t-shirts` (query kept). | `curl -I` (308 + Location) |
| **6.10** | Unknown Category / Product / Shop | `/en/c/nope`, `/en/p/nope`, `/en/shop/nope` | Open each. | Real **404** status; localized "Page not found" card inside the normal header/footer with "Go to the home page" / "Browse all products". | `tmp/storefront/redesign/p2-05-not-found-in-shell.jpg` |
| **6.11** | Zero Results | `/en/search?q=xyznonexistent99`, or filters that match nothing | Search / filter. | "No matching products found"; without filters → spelling hint + "Browse all products"; with filters → "Try removing one" + "Clear all filters". | `tmp/storefront/redesign/p2-02-search-all-deduped.jpg` |
| **6.12** | Mobile Filters Drawer | Listing at 390px | Tap "Filters (n)". | Toolbar (count, Filters, Sort) fits with no horizontal scroll; drawer slides in from the right with the same facet panel; choosing a filter navigates and closes it. | `tmp/storefront/redesign/p2-08-mobile-toolbar-and-drawer.jpg` |
| **6.13** | Progressive "Load More" & Auto-Load | Search, Category or Shop listing | Click "Load more products" on page 1; scroll past page 2. | First page renders SSR with numbered `<a href>` pagination fallback; clicking "Load more" fetches `/api/search` and appends cards without CLS; pages 3–4 auto-load via IntersectionObserver; URL updates shallowly (`replaceState`); Back navigation restores scroll and loaded items from `sessionStorage`. On deep link (`?page=N` where `initialPage > 1`), a "Back to page 1" banner is displayed at the top and numbered `<Pagination>` remains visible below the stream. | Verified via BFF proxy and `listing-grid-stream.test.tsx` |
| **6.14** | Relative Hard Cap & Resiliency | Listing with > 240 items | Scroll/load 10 pages relative to initial page (`page - initialPage + 1 >= 10`). | Auto-load pauses; displays "Showing {count} of {total} products — refine your filters or go to page {nextPage}" with link to deeper server-rendered pages. On network failure or offline, displays inline retry without dropping loaded cards. | Verified via `listing-grid-stream.test.tsx` and unit tests |

---

#### Group 6b: Header Search Autocomplete

Phase 11 (2026-11-18). `GET /catalog/v1/search/suggest` via BFF `/api/search/suggest` (plan/11 section 5). WAI-ARIA combobox.

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **6b.1** | Suggestions panel | Header search, desktop | Type `tee`. | Panel under the field (never covers it): **Suggestions** (matched words bold), **Categories** ("tee in T-Shirts"), **Products** (thumb, title, price), "See all results for “tee”". One product row per product. | `tmp/storefront/phase-11/p11-01-desktop-suggest-tee.jpg` |
| **6b.2** | No request per keystroke | Same | Type `cotton` quickly. | Exactly one `/api/search/suggest` call (150ms debounce, older request aborted); answers cached per query+department, so backspacing is instant. | live check (1 request for 6 keys) |
| **6b.3** | Keyboard | Same | ↓ ↓, Enter; then Esc. | Focus stays in the input; `aria-activedescendant` follows the highlighted row; Enter opens it (suggestion → search, category → `/c/<path>`, product → PDP); Enter with nothing highlighted submits the typed text; Esc closes, a second Esc clears; ↑ from the input wraps to the last row. | `combobox-model.test.ts`; live check |
| **6b.4** | Screen reader | Same | Listen after typing. | Polite announcement "{n} suggestions available. Use up and down arrows to browse."; listbox has a label; groups are labelled. | live check |
| **6b.5** | Recent searches | Empty field, after a search | Focus the empty field. | "Recent searches" (max 6, newest first, case-insensitively unique) with **Clear** and per-row ×; Delete removes the highlighted one. Stored in localStorage; blocked/corrupt storage = no list, no error. | `tmp/storefront/phase-11/p11-02-recent-searches.jpg`; `recent-searches.test.ts` |
| **6b.6** | Department scope | Header select = Fashion | Type `tee`. | Only Fashion results; "See all" → `/en/search?q=tee&categoryPath=fashion`. | live check |
| **6b.7** | Mobile sheet | 390px | Focus the search row and type. | Full-screen sheet with Back (←), page scroll locked behind it, results under the field; Back closes and restores scroll. | `tmp/storefront/phase-11/p11-03-mobile-sheet.png` |
| **6b.8** | Short / long input | Type `a`, or > 64 chars | — | No request under 2 characters (recent searches stay); the BFF rejects bad input with `400 INVALID_QUERY` and never calls the API. | `suggest/route.test.ts` |

---

#### Group 7: Product Detail Page (PDP), Buy-Box Card & Variant Picker

Layout (desktop): gallery (left) · brand link, title, variant picker and "About this item" (centre) · sticky buy box (right); "Product details", then the suggestions of `52` RC-T32 below (Frequently bought together, Compare with similar items, Customers also bought, Customers who viewed this also viewed, More from this seller, Best sellers in <category>, Recently viewed; the old "More in <category>" rail was replaced in RC3). Phones stack the three columns. Demo data: `classic-cotton-tee` (Color × Size, sparse: Black/S, Black/M, White/M, Blue/L; colour-tagged images + one pending image), `galaxy-s-flagship` (Storage before Color), `quiet-comfort-headphones` (image + video) — seeded by `packages/db/prisma/seed/demo/media.ts`.

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **7.1** | Default Variant on First Paint | `/en/p/classic-cotton-tee` | Open with no `?v=`. | The first variant whose buy-box offer is in stock is selected server-side (Black/S): its price, stock, seller and Black-tagged images are already in the HTML (no JS needed). | `tmp/storefront/redesign/p3-01-pdp-default-black-s.jpg` |
| **7.2** | Variant Picker Keeps the Other Choices | Picker | From Black/S click size M. | Switches to Black/M instantly (no reload, no new history entry); URL becomes `?v=<Black/M id>` via `history.replaceState`. | `tmp/storefront/redesign/p3-03-black-m-sale-and-other-sellers.jpg` |
| **7.3** | Value Not Offered With Current Choices | Picker | On Black/S, White and Blue are dashed ("not available with your other choices"); click Blue. | Jumps to the closest existing combination (Blue/L) instead of keeping a size that doesn't exist (the old picker picked the first variant with the clicked value and ignored the other axes). Out-of-stock combinations are struck through but still selectable. | `tmp/storefront/redesign/p3-02-pick-blue-jumps-to-L.jpg` |
| **7.4** | Axis & Value Order | `/en/p/galaxy-s-flagship` | Inspect picker. | Axes follow `product_option.position` (Storage before Color), values `product_option_value.position`; colour axes render swatch chips (`swatch_hex` / swatch image), others text buttons; touch targets ≥ 44px. | `tmp/storefront/redesign/p3-08-phone-storage-first-white-unavailable.jpg` |
| **7.5** | Deep Link `?v=` | `/en/p/classic-cotton-tee?v=<Blue/L id>` | Open directly. | Server renders Blue/L: price $21.99, Blue gallery, `Product` JSON-LD `sku: TEE-BLU-L` with that variant's offers. Canonical stays `/en/p/classic-cotton-tee`. | `curl` of the HTML head + JSON-LD |
| **7.6** | Stale / Unknown `?v=` | `?v=<unknown uuid>` | Open. | 200 with the default variant and a notice "That option is no longer available — showing the closest match." (plan/26 section 8). Repeated `?v=` keys use the first. | `tmp/storefront/redesign/p3-07-stale-v-param-notice.jpg` |
| **7.7** | Variant Gallery | Gallery | Switch Black → Blue → Black. | Gallery shows media tagged to the selected colour first (most specific first), then untagged media; other colours' images are hidden; resets to image 1 only when the media set changes (a size change keeps the current image). Pending/rejected media never appear. | `p3-01` / `p3-02` |
| **7.8** | Thumbnails, Magnifier & Viewer | Gallery | Hover thumbnail 2 (mouse); hover the main image; click the expand button; press → and ←; Esc. | Hover previews (mouse only — taps use click); main image zooms 2× under the pointer; the viewer opens on the current image and arrow keys move exactly one image ("Image 2 of 3"); Esc closes. Phones get prev/next buttons on the stage. | `tmp/storefront/redesign/p3-04-lightbox-arrow-key.jpg`, `p3-05-hover-zoom.jpg` |
| **7.9** | Video | `/en/p/quiet-comfort-headphones` | Click the play-badged thumbnail. | Stage swaps to a native `<video controls>` with poster; no viewer button for video. | `tmp/storefront/redesign/p3-06-video-in-gallery.jpg` |
| **7.10** | Buy Box | Buy box | Inspect Black/M. | Winning offer price (Apex Sellers $16.99, "List: $17.99" struck through; active promotional sales display UTC "Sale ends {date}" in warning color on SSR/first paint, smoothly transitioning on mount to relative countdown "Ends in {hours}h {minutes}m" when < 48h away, updating once a minute, and disappearing at 0; when countdown hits 0 without a page reload, the countdown line hides cleanly while the displayed price stays as rendered until subsequent page load or navigation revalidates the offer), "In Stock" ("Only N left" at ≤ 5), delivery, seller link (+ verified badge), localized condition; "N other sellers from $X" expands natively (`<details>`, works without JS) to the other offers. Expired sales cleanly revert to regular price with no sale badge. No offers → "No seller currently offers this option." | `p3-03` |
| **7.11** | Disabled Add to Cart | Buy box | Inspect CTA. | Disabled (`aria-disabled="true"`) with "Ordering coming soon" until cart ships (plan/12). | `p3-03` |
| **7.12** | Description | "About this item" | Inspect. | The seller TipTap description renders as real headings/lists/links (seller h2/h3 demoted under the section h2); text is escaped, external links get `rel="nofollow ugc noopener noreferrer"`, unsafe hrefs render as plain text (`rich-text.test.tsx`). No description → no section. | `p3-01` |
| **7.13** | Related Rail | Below details | Inspect. | "More in <leaf category>" rail of other products from that category; hidden when there are none or search fails (`related-rail.test.tsx`; demo categories hold one product each, so it is absent in the screenshots). | unit test |
| **7.14** | Phone Width | 390px | Open the tee PDP. | Single column (gallery, thumbnails strip, title, picker, about, buy box); no horizontal scroll (378 ≤ 388px). | `tmp/storefront/redesign/p3-09-mobile-390-gallery.jpg`, `p3-10-mobile-390-picker-buybox.jpg` |
| **7.15** | Real 404 | `/en/p/does-not-exist` | Request. | HTTP 404 with the in-shell not-found card. | `curl -w %{http_code}` |

---

#### Group 8: Public Seller Storefront (Shop Page)

`/en/shop/:slug`: store header (banner, logo or initial, name, verified badge, product count, country, "Selling since"), in-store search, then the standard listing (departments, availability, brands, chips, sort, pages) scoped to this shop. Demo shops: `shopnetic-retail` (3 products), `apex-sellers` (1 product, on sale).

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **8.1** | Store Header | `/en/shop/shopnetic-retail` | Open. | Banner (gradient when none), logo or initial, name (h1), verified badge only for KYC-verified sellers, "3 products · Based in United States · Selling since October 2026", description. | `tmp/storefront/redesign/p4-01-shop-retail-own-prices.jpg` |
| **8.2** | This Shop's Prices | Both demo shops | Compare the tee on each shop. | One card per product. Cards show **this shop's** offer, not the buy box: Shopnetic Retail $19.99; Apex Sellers $16.99 with "$17.99" struck through; stock badge is this shop's stock; no "Sold by"/"N offers" line. | `p4-01`, `tmp/storefront/redesign/p4-02-shop-apex-sale-price.jpg` |
| **8.3** | In-Store Search | Store search box | Type "galaxy", Enter. | `?q=galaxy` on the shop URL, "1 result", query kept in the box, `noindex, follow`; the site header search stays empty (it only mirrors `q` on `/search`). | `tmp/storefront/redesign/p4-03-in-store-search-and-sorts.jpg` |
| **8.4** | Sorts Offered | Sort menu | Open. | Only Featured and Newest Arrivals: the index sorts by buy-box price, which would order cards by another shop's price. A hand-edited `?sortBy=price_desc` falls back to Featured. | `p4-03` |
| **8.5** | Filters | Sidebar | Pick Electronics, tick In stock only. | Department drill-down (Phones, Audio), chips "Electronics", "In stock only", "Clear all filters"; "in stock" means this shop's stock (`inStockSellerSlugs`). No price filter in a shop (same reason as 8.4). | `tmp/storefront/redesign/p4-04-department-and-in-stock-filters.jpg` |
| **8.6** | Unknown or Unapproved Shop | `/en/shop/nope`, `fx-seller-review`, `fx-seller-suspended`, `fx-seller-offboarding` | Request. | HTTP 404 (API and page) — only `approved` sellers have a public shop. | `curl -w %{http_code}` |
| **8.6b** | Seller Suspension & Freshness | Admin/DB seller status transition | Suspend an approved seller in admin/DB; observe `/en/shop/<slug>` and search shop filter; restore/approve. | Within one outbox relay poll cycle, seller emits `seller.status_changed` → `reindex_seller` job dispatched to indexer; `/en/shop/<slug>` returns 404 immediately; Meilisearch strips `sellerSlugs` across all that seller's variant documents (hits drop to 0). On re-approval, shop returns 200 and documents are re-indexed. | Live verified via scratch script & API curls; unit-tested in `outbox-relay.test.ts` & `search-index-processor.test.ts` |
| **8.7** | SEO | `/en/shop/apex-sellers` | Inspect head. | Title "Apex Sellers \| Shopnetic", description = shop description (≤ 155), canonical = clean shop URL, `index, follow`; in-store search/filters `noindex, follow`, page N self-canonical. JSON-LD `Store` (name, url, description, logo/image when set, `addressCountry`) + `BreadcrumbList` (Home › shop). | `curl` of the HTML |
| **8.8** | Phone Width | 390px | Open. | Header stacks, search box full width, Filters + Sort toolbar, 2-column grid; no horizontal scroll (378 ≤ 388px). | `tmp/storefront/redesign/p4-06-mobile-390.jpg` |
| **8.9** | SQL Grouping & Paging | `/catalog/v1/sellers/:slug` | Request with `sort=newest|price_asc|price_desc&page=1`. | Database query uses `DISTINCT ON (v.product_id)` in CTE `product_best_offers` with outer sorts and `LIMIT/OFFSET`. Chooses best in-stock offer first, then cheapest offer; returns exact `COUNT(DISTINCT v.product_id)` and accurate `totalPages`. | Integration tests in `storefront-shop.integration.test.ts` (6 passing) |

---

#### Group 9: SEO Infrastructure, Dynamic Sitemap & Schema.org JSON-LD

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **9.1** | Dynamic XML Sitemap | Route (`/sitemap.xml`) | Fetch `/sitemap.xml`. | Returns valid XML `<urlset>` containing canonical URLs for home, public categories, and published products with priority and changefreq tags. | `tmp/storefront/01-home.png` |
| **9.2** | Search Engine Robots.txt | Route (`/robots.txt`) | Fetch `/robots.txt`. | Allows indexing of public routes while disallowing `/api/`, `/account/`, `/cart/`, `/checkout/`, and `/*/search`; links to Sitemap URL. | `tmp/storefront/01-home.png` |
| **9.3** | PDP Structured Data | `/en/p/classic-cotton-tee` (± `?v=`) | Inspect JSON-LD. | Escaped `Product` for the variant on screen — `url`, `sku`, its gallery `image`s, `brand`, `category`, one `Offer` per seller (buy-box first; `price` as a decimal string, `priceValidUntil: "YYYY-MM-DD"` when active promotional sale exists, `availability`, `itemCondition`, `seller`), `aggregateRating` only when reviews exist — plus `BreadcrumbList`. Title "<product> — Shopnetic", meta description from the description's plain text (≤ 160 chars), OG image = first image of the selected variant. | `curl` of the HTML |
| **9.3b** | Promotional Sale Window Freshness & Sweeper | Offer promotional sale dates crossing `now` | Set offer `saleEndsAt` in near future; observe PDP buy box and search document before and after expiration. | While sale is active: buy box displays discounted price + "Sale ends {date}" and JSON-LD includes `priceValidUntil`. Once expired: API immediately falls back to regular price via `activeSalePriceMinor(offer, now)`. Background worker sweep (`sale-window-sweeper`) sweeps offers crossing watermark `search:sale-window:last-run`, recalculates `inventory.buybox` for each variant *before* dispatching deduplicated `variant.sale_window_transition` jobs (`attempts: 3` with backoff) to `search_index` queue. If any recalculation fails, the watermark is retained. After expiry, listing cards in search and category views revert to the regular or next-best offer price (e.g. from expired $14.03 to $15.35) without manual reindex. | Live verified via API / PDP curl, worker processor execution, and Chrome card screenshot (`tmp/storefront/catalog/classic-cotton-tee-buybox-reverted.png`) |
| **9.4** | Noindex on Filtered/Search/Deep Pages | Meta robots + canonical | Inspect `/en/search?q=tee`, `/en/c/fashion?inStockOnly=true`, `/en/c/fashion?page=2`. | Search: `noindex, follow`, canonical `/en/search`. Filtered category: `noindex, follow`, canonical = clean category URL. Page 2+: `noindex, follow`, self-canonical (`?page=2`) — never page N → page 1. Clean `/en/c/fashion`: `index, follow`. | `curl` of the HTML head |
| **9.5** | Category Structured Data | `/en/c/fashion` | Inspect JSON-LD. | `BreadcrumbList` (absolute URLs) + `ItemList` of the products shown (positions continue across pages). JSON-LD is escaped so seller text containing `</script>` can't break out (`apps/storefront/src/lib/json-ld.test.ts`). | `tmp/storefront/redesign/p2-04-category-fashion.jpg` |

---

#### Group 10: Network, Loading & Synthetic Fault Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **10.1** | No Route-Level Suspense | Any public page. | There is deliberately **no** `(public)/loading.tsx`: it streamed a 200 before `notFound()`/`permanentRedirect()` ran (soft 404s) and wrapped PDP primary content in Suspense (`28` section 9). Page shells render blocking; only listings stream (10.2). | 6.9 / 6.10 status checks |
| **10.1b** | Rails Fetch Failure | `x-debug-fault: 500` / `DEV_FAULT_ROUTES=/catalog/v1/merchandising` or API down. | Home still renders header, hero, department cards and seller band; the rails are simply absent — the "new products are on their way" empty message is shown **only** when the rails call succeeded with zero products (failure ≠ empty, `CODING-RULES.md` section E5). | `apps/storefront/src/features/catalog/api.test.ts` |
| **10.2** | Listing Skeleton on Every Change | `DEV_RESPONSE_DELAY_MS` on `/catalog/v1/search`; change a filter, sort or page. | Title/breadcrumbs stay; results area is a `<Suspense key={url}>` → sidebar + toolbar + grid skeleton replaces the old rows immediately (no frozen stale results, `CODING-RULES.md` section E4). | `apps/storefront/src/features/catalog/listing/listing-skeleton.tsx` |
| **10.2b** | Search Engine Down | Meilisearch unreachable / rejects the query (`503 SEARCH_UNAVAILABLE`), or `x-debug-fault: 500` on `/catalog/v1/search`. | Listing shows "We couldn't load these products" + "Try again" — never the zero-results message (section E5). | `tmp/storefront/redesign/p2-01-listing-error-state.jpg` |
| **10.2c** | Product API Down / Malformed | API 5xx, network failure or a response that fails `storefrontProductDetailSchema` on `/catalog/v1/products/:slug`. | A response that fails validation is first re-read once with `cache: 'no-store'` (the data cache can hold a pre-contract-change response for up to 60 s after a deploy). Still failing → error boundary: full page loads (browsers and bots) get **500**; client-side navigations show the error UI in place (RSC payload status is irrelevant to crawlers). **Never** `notFound()`: an outage must not tell crawlers the product is gone. Only a real API 404 renders the 404 page. | `apps/storefront/src/features/catalog/api.test.ts`; injected-failure check: Chrome/Googlebot/facebookexternalhit UAs all 500 |
| **10.2d** | Search Down on a Shop Page | Search request fails (injected: storefront `searchProducts` returns `null` for a shop). | The store header still renders; the grid becomes the shop endpoint's products (database, newest first) under "Search and filters for this store are temporarily unavailable — showing all of its products." — not an error card, not "no products". Shop API down or malformed → error boundary (500), never a 404 (`api.test.ts`). | `tmp/storefront/redesign/p4-05-search-down-db-fallback.jpg` |
| **10.3** | Synthetic 500 Server Fault | Inject `x-debug-fault: 500` on catalog API routes. | Next.js public error boundary (`error.tsx`) catches error gracefully and displays user-friendly "Something went wrong" message with a working "Try again" retry button. | `tmp/storefront/01-home.png` |
| **10.4** | Complete Offline Mode | DevTools network set to Offline. | UI preserves rendered shell and displays localized offline connection guidance. | `tmp/storefront/01-home.png` |
| **10.5** | Autocomplete: engine down | Suggest returns 5xx (or `x-debug-fault: 500` on the BFF). | Panel shows "Suggestions are unavailable right now. Press Enter to search." — the field keeps working; errors are never cached (`Cache-Control` only on 200). | `suggest/route.test.ts`; live check |
| **10.6** | Autocomplete: slow engine | `x-debug-delay: 2500` on the BFF / slow response. | Spinner in the field, previous results stay visible; BFF gives `504 UPSTREAM_TIMEOUT` after `SEARCH_SUGGEST_TIMEOUT_MS` (1.5s) instead of hanging. | live check: 504 at 1.505s |
| **10.7** | Autocomplete: offline | DevTools offline, type in the search. | "You're offline. Suggestions will come back when you reconnect." — distinct from the server-error message. | `tmp/storefront/phase-11/p11-04-offline-state.png` |
| **10.8** | Header session read fails | `/api/auth/session` fails / offline. | Header shows the signed-out state ("Hello, sign in"); never an error in the header. | `session-store.test.ts` |
| **10.9** | Cart Loading Skeleton Geometry Match | Inject delay via `DEV_RESPONSE_DELAY_MS` or network latency on `/cart/v1`. | Header, page title, and layout structure remain steady while item lines, seller groups, and summary sidebar display animated pulse skeletons matching final component geometry. | `tmp/storefront/12b/cart-loading-skeleton.png` |
| **10.10** | Cart Synthetic Server 500 Fault | Inject `DEV_FAULT_STATUS=500` on `/cart/v1`. | UI renders localized error state ("We couldn't load your cart right now") with functional "Try again" retry trigger without uncaught exceptions or blank page crashes. | `tmp/storefront/12b/cart-error-500.png` |
| **10.11** | Cart Offline Disconnection Guidance | DevTools set to Offline mode. | UI detects offline status and displays localized connection guidance ("You appear to be offline") with advice to check network connectivity. | `tmp/storefront/12b/cart-offline.png` |
| **10.12** | Pending Delete Flush on Pagehide / Navigation | Trigger delete on cart item, then navigate away or close window before 20s undo countdown expires. | Pending deletion is immediately transmitted via `fetch(..., { method: 'DELETE', keepalive: true })`, committing the database removal so the item does not reappear upon return. | `use-cart-undo-delete.ts` verified |
| **10.13** | Cart: qty / save / move fail | Send `x-debug-fault: 500` on `/api/cart/*` (the cart BFF forwards `x-debug-*` outside production), then press +, Save for later, Move to Cart. | Localized error toast per action ("Failed to update quantity", "Could not save item for later", …); the stepper rolls back to the server value; lines stay; no blank page. | live check (12c) |
| **10.14** | Cart: slow qty save | `x-debug-delay: 2500`, press + then + + again while saving. | The line shows a spinner ("Updating quantity…", `aria-busy`); the later clicks are queued and sent after the first save — final qty = last clicked value (one PATCH per in-flight step, never a lost click). | live check: 1 → 2 → 4 |
| **10.15** | Cart: changed in another tab | Change a line's qty in another tab, then press + in this tab. | 409 → toast "Cart was updated in another window. Refreshing…" and the line shows the other tab's qty. | live check (12c) |
| **10.16** | PDP Add to Cart fails / no network | `x-debug-fault: 500` on add, or the request fails at network level. | "Could not add item to cart" / "Network error adding item to cart" toasts; no drawer; button re-enabled. | live check (12c) |
| **10.17** | Price / stock change on an open cart | Staff raises one offer's price, lowers another, sets a third offer's stock to 0, then the buyer reloads the cart. | Price rise: amber row "Price increased from $X to $Y" + Accept new price / Remove, checkout blocked until accepted. Price drop: new price with "was $X" struck through — stays on later reloads until acknowledged. Stock 0: line moves to "Unavailable items" with **out of stock** (not "paused"), excluded from totals; Save for later works. | `tmp/storefront/12c/` |
| **10.18** | Parallel revalidation | Header badge + cart page (+ other tabs) load the cart at the same moment while a line is unavailable. | Exactly one open alert per line and reason (no duplicate alerts); a line has one blocking reason at a time. | `cart.service.integration.test.ts` |

---

#### Group 11: Shopping Cart Page, Mini-Cart Drawer & PDP Buy Bar

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **11.1** | Empty Cart State (Desktop & Mobile 390px) | `/en/cart` | Visit `/en/cart` with no active cart items. | Clean centered empty state renders cart icon, localized title, subtitle, and primary "Continue shopping" button linking to `/en/search`. If saved items exist, they remain accessible below the empty notice. | `tmp/storefront/12b/cart-empty-desktop.png`, `tmp/storefront/12b/cart-empty-mobile-390.png` |
| **11.2** | PDP Mobile Sticky Buy Bar (<768px) | `/en/p/[slug]` | View PDP on mobile viewport (<768px) and scroll past buy box. | Fixed bottom bar displays product thumbnail, title, price, and active "Add to Cart" button with safe-area bottom padding (`pb-safe`) and >= 44px tap target. Positioned at `z-30` strictly beneath toast notifications (`z-50`). Appears only when the buy box scrolls out of view via `IntersectionObserver`. Hides on viewports >= 768px. | `tmp/storefront/12b/pdp-sticky-buy-bar-390.png` |
| **11.3** | Mini-Cart Drawer on Add to Cart | `/en/p/[slug]` | Click "Add to Cart" from PDP buy box or mobile sticky bar. | Right slide-over drawer animates open displaying "Added to Cart" confirmation, product thumbnail, title, variant details, unit price, updated cart subtotal, "View Cart" navigation link, and Phase 14 checkout button. Drawer only opens on explicit Add to Cart actions (header cart icon links directly to `/cart`). | `tmp/storefront/12b/mini-cart-drawer-desktop.png` |
| **11.4** | Multi-Seller Cart Organization & Subtotals | `/en/cart` | Add items from multiple distinct sellers. | Cart automatically partitions items into dedicated seller cards with store badge and seller name. Each group renders its own per-seller subtotal line (`Subtotal (N items): $X.XX`). Header cart button dynamically reflects merged total item count badge. | `tmp/storefront/12b/cart-active-desktop.png`, `tmp/storefront/12b/cart-active-mobile-390.png` |
| **11.5** | Stepper Quantity Controls & Boundary Clamping | `/en/cart` | Adjust item quantity using `[-]` and `[+]` buttons. | Stepper bounds input strictly between `minQty` (default 1) and `maxQty` (minimum of `offer.maxQty`, live stock, and platform cap 10). Reaches upper cap disables `[+]`. Quantity updates trigger optimistic subtotal recalculation and optimistic UI updates with backend concurrency checks. | `cart-line-item.tsx` verified |
| **11.6** | Price Change Alerts & Was $X Strikethrough | `/en/cart` | View cart after seller updates offer price. | Price drop displays "Price dropped by $X" info badge, with original price formatted as "was $X" strikethrough. Price increase renders yellow action-required banner with "Review" jump link and row-level "Accept new price" and "Remove" options. Checkout is blocked (`canCheckout: false`) until accepted. | `tmp/storefront/12b/cart-alerts-and-unavailable.png` |
| **11.7** | Unavailable Items Demotion & Reason Badges | `/en/cart` | View cart with out-of-stock or paused items. | Unavailable items are automatically demoted to a distinct dimmed section beneath active seller groups. Clear status badge explains reason. Excluded from cart subtotal, item badge count, and checkout eligibility. Provides direct "Save for later" and "Remove" actions. | `tmp/storefront/12b/cart-alerts-and-unavailable.png` |
| **11.8** | Soft Deletion with 20s Undo Toast & Dismissal | `/en/cart` | Click "Remove" on an active cart item. | Item immediately vanishes from view and is excluded from subtotal, count badge, and checkout validation. An undo toast with 20s countdown appears (rendered via mounted `<Toaster />`). Clicking "Undo" restores the item instantly; staging a second delete dismisses the earlier undo toast. | `tmp/storefront/12b/cart-undo-toast.png` |
| **11.9** | Save for Later & Move to Cart Workflow | `/en/cart` | Click "Save for later" on active or unavailable item. | Item transitions to "Saved for later" section (`cart.saved_item`, max 100 items). Clicking "Move to Cart" restores the item to active seller groups if stock permits, triggering immediate recalculation of cart totals and header badge. | `saved-for-later-section.tsx` verified |
| **11.10** | Order Summary Sidebar & Phase 14 Checkout Gate | `/en/cart` | View order summary sidebar as guest and signed-in buyer. | Displays subtotal, shipping/tax estimation notices, and total. For guest users: displays "Sign in to check out" button navigating to `/login?next=/cart`. For authenticated buyers: displays disabled button with "Checkout opens soon" helper text. | `tmp/storefront/12b/cart-active-desktop.png` |

---

#### Group 12: Brand Directory & Brand Pages

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **12.1** | Brand Directory (Desktop & Mobile 390px) | `/[locale]/brands` | Visit `/en/brands` on desktop and mobile viewports. | Alphabetical A–Z jump bar (`#` for digits/non-Latin) with empty letters dimmed/disabled. Active brands grouped by display name with logo or fallback monogram, brand name, and live product count from Meilisearch. Hidden for brands with 0 products. | `tmp/storefront/13/brands-directory-desktop.png`, `tmp/storefront/13/brands-directory-mobile-390.png` |
| **12.2** | Brand Detail Page | `/[locale]/brands/[slug]` | Visit active brand page (e.g. `/en/brands/bose`). | Brand header renders logo/monogram, display name, and live product count. Product catalog renders via `ListingResults` with `scope: { kind: 'brand' }`. Brand facet is hidden in the filter panel; department, price, and availability filters work. | `tmp/storefront/13/brand-page-desktop.png`, `tmp/storefront/13/brand-page-mobile-390.png` |
| **12.3** | Merged Brand 308 Permanent Redirect | `/[locale]/brands/[slug]` | Request a merged brand slug (e.g. `/en/brands/fx-merged-brand`). | Resolves the merge chain to the final canonical live brand and returns HTTP 308 Permanent Redirect to `/[locale]/brands/fx-no-aliases` (which displays live products). | `tmp/storefront/13/brand-redirect-308.png`, `curl -I` |
| **12.4** | Inactive or Non-existent Brand 404 | `/[locale]/brands/[slug]` | Request deleted, inactive, or non-existent slug. | Triggers Next.js `notFound()`, returning real HTTP 404 and rendering localized not-found card. Outage or API 5xx throws to error boundary (500), never a false 404. | `tmp/storefront/13/brand-not-found-404.png` |
| **12.5** | Zero-Product Brand Indexing Gate | `/[locale]/brands/[slug]` | Visit direct URL of an active brand with 0 products. | Page renders clean empty state with `robots: { index: false, follow: true }` (`noindex`), preventing thin content indexing while remaining accessible to direct visitors. | `tmp/storefront/13/zero-product-brand.png` |
| **12.6** | Cross-Linking on PDP and Product Cards | `/en/p/[slug]` & Product Cards | Inspect brand link on PDP header and product cards across listings and rails. | Brand name links directly to `/[locale]/brands/[slug]`. Product card uses valid HTML overlay pattern (`z-[1]` overlay over image, brand link at `z-10` as `block self-start w-fit max-w-full truncate` — sized to its text, long names end in "…" inside the card) with brand link clickable independently without vertical title overlap. Live check: on `/en/search` and `/en/brands/fx-long-brand` @390, `scrollWidth === clientWidth` and the fx-long-brand name stays inside its card. **Tap-target exception (owner, 2026-11-19):** the card brand link is a small inline text link (~16 px tall), exempt from the buyer-UI ≥ 44 px rule because the whole card is the primary ≥ 44 px target (overlay link) and the brand page is also reachable from the PDP "Visit the … store" link; it still meets WCAG 2.2 AA 2.5.8 through spacing. Do not pad it with negative margins (overlaps the title link). | `tmp/storefront/13/pdp-brand-link.png`, `tmp/storefront/13/product-card-search.png` |
| **12.7** | SEO, JSON-LD & XML Sitemap | `/en/brands`, `/en/brands/[slug]`, `/sitemap.xml` | Inspect metadata, structured data, and XML sitemap. | Emits Schema.org `Brand` and `BreadcrumbList` JSON-LD. `sitemap.xml` includes `/[locale]/brands` and all active indexed brand URLs (`productCount > 0`). ISR 300s caching applied to directory and brand detail pages (`revalidate = 300`). | `curl -s /sitemap.xml` verified |
| **12.8** | Brand Resiliency & Error Handling | `/[locale]/brands/[slug]` | Inject search delay via `DEV_RESPONSE_DELAY_MS=3000` or fault via `DEV_FAULT_STATUS=500`. | Delayed search renders `ListingSkeleton` without layout shift. API server fault renders localized RFC-9457 error card with functional "Try again" retry button (with `try/catch` fallback in `generateMetadata` preventing unstyled `global-error.tsx`). | `tmp/storefront/13/resiliency-loading-skeleton.png`, `tmp/storefront/13/resiliency-error-500.png` |

---

## UI Tests Specification (Checkout, Orders & Motion)

### Group 13: Checkout Stepper & Order Placement Flow

Verified in `apps/storefront` against `apps/api` checkout sessions, stock hold reservations, address management, fake payment provider simulation, and order confirmation.

| # | Scenario | Route | Action / Trigger | Expected Result | Verified Artifact / Test |
|---|---|---|---|---|---|
| **13.1** | Guest Authentication Intercept | `/[locale]/checkout` | Visit `/en/checkout` while signed out or unauthenticated. | Displays clean guest sign-in screen with "Sign in to check out" CTA linking to `/en/login?next=/en/checkout` with post-login redirect retention. | `tmp/storefront/14/01-guest-checkout-desktop.png`, `tmp/storefront/14/01-guest-checkout-mobile-390.png` |
| **13.2** | Empty Cart Redirect Gate | `/[locale]/checkout` | Visit `/en/checkout` with empty buyer cart. | BFF session initialization detects `CART_EMPTY` and cleanly redirects buyer back to `/[locale]/cart`. | `checkout-view.tsx` redirect test |
| **13.3** | Step 1: Shipping Address Selection & Creation | `/[locale]/checkout` | Expand Step 1; pick default address or add new via form. | Displays saved address cards with radio indicator and "Default" badge; inline collapse allows adding new address with US state selection, ZIP code, and E.164 phone validation; enforces 20 address cap with `ADDRESS_LIMIT` warning. | `tmp/storefront/14/02-checkout-step1-addresses-desktop.png`, `tmp/storefront/14/02-checkout-step1-addresses-mobile-390.png` |
| **13.4** | Step 2: Multi-Seller Delivery Review | `/[locale]/checkout` | Save shipping address and advance to Step 2. | Shows per-seller delivery groups with estimated handling days and calculated shipping cost (or "FREE Shipping" when $0). | `tmp/storefront/14/03-checkout-step2-delivery-desktop.png`, `tmp/storefront/14/03-checkout-step2-delivery-mobile-390.png` |
| **13.5** | Step 3: Payment Method Simulation Cards | `/[locale]/checkout` | Advance to Step 3. | Displays "Test mode" badge and selectable simulation payment cards (Visa Success `pm_card_visa`, Card Declined `pm_card_chargeDeclined`, Insufficient Funds `pm_card_insufficientFunds`). | `tmp/storefront/14/04-checkout-step3-payment-desktop.png`, `tmp/storefront/14/04-checkout-step3-payment-mobile-390.png` |
| **13.6** | Step 4: Review, Stock Hold & Order Summary | `/[locale]/checkout` | Advance to Step 4. | Automatically triggers `POST /sessions/:id/hold` to reserve warehouse stock; renders interactive CountdownRing during the last 5 minutes of hold; sticky summary shows items subtotal, shipping, estimated tax, and grand total. | `tmp/storefront/14/05-checkout-step4-review-desktop.png`, `tmp/storefront/14/05-checkout-step4-review-mobile-390.png` |
| **13.7** | Idempotent Order Placement Saga | `/[locale]/checkout` | Click "Place your order" CTA. | Forwards unique `Idempotency-Key` across retries; displays loading spinner and disables double-click; places order and redirects to order confirmation upon authorization. | `tmp/storefront/14/06-order-placed-desktop.png` |
| **13.8** | Order Confirmation Page & Check Burst | `/[locale]/orders/[orderNumber]/confirmation` | Direct visit after placement. | Displays animated `SuccessCheckBurst` checkmark, Crockford Base32 order number, email delivery banner, per-seller order groups, and "Continue shopping" / "View your orders" actions. | `tmp/storefront/14/07-order-confirmation-desktop.png`, `tmp/storefront/14/07-order-confirmation-mobile-390.png` |
| **13.9** | Order History List & Detail Views | `/[locale]/account/orders` | Visit `/en/account/orders` and detail `/en/account/orders/:orderNumber`. | Displays chronological orders list with status badge, item thumbnails, and "Load more" cursor pagination; detail view shows sub-order breakdown, shipping address, and tracking status timeline. | `tmp/storefront/14/08-account-orders-desktop.png`, `tmp/storefront/14/08-account-orders-mobile-390.png` |

---

### Group 14: Motion & Delight Micro-interactions (G14)

| # | Scenario | Component | Action / Trigger | Expected Result | Verified Artifact / Test |
|---|---|---|---|---|---|
| **14.1** | Add to Cart Spring & Header Pulse | `MotionButton`, `CartButton` | Click "Add to Cart" on PDP. | Button springs on tap (`scale: 0.97`); header cart quantity badge expands with animated pop/pulse (`scale: 1.25` -> `1.0`); respects `prefers-reduced-motion`. | `pdp-buy-box.tsx`, `cart-button.tsx` |
| **14.2** | Product Card Pointer-Fine Hover Lift | `ProductTile` | Hover over card on desktop (`@media(pointer:fine)`). | Smooth 200ms lift (`-2px`, `shadow-md`); no sticky hover effect on mobile touch devices. | `product-card.tsx` |
| **14.3** | Gallery Cross-Fade Transition | `Stage` | Switch variant or click gallery thumbnail on PDP. | Gallery stage smoothly cross-fades image transition without abrupt layout shift or hydration flicker. | `pdp-gallery.tsx` |
| **14.4** | Checkout Step Accordion Smooth Collapse | `AnimatedCollapse` | Switch between checkout steps 1 through 4. | Previous step smoothly collapses (`height: 0, opacity: 0`) while target step expands (`height: auto, opacity: 1`) using 220ms ease-out spring physics. | `checkout-view.tsx` |
| **14.5** | Stock Hold Countdown Ring | `CountdownRing` | Enter Step 4 during last 5 minutes of stock reservation. | SVG circular path dynamically animates dashoffset showing proportional remaining hold time; smoothly alerts user before expiration. | `step-review-place.tsx` |
| **14.6** | Order Confirmation Checkmark Burst | `SuccessCheckBurst` | Land on order confirmation screen. | SVG checkmark path smoothly draws with stroke-dashoffset spring burst and celebratory pulse on initial mount. | `order-confirmation-view.tsx` |
| **14.7** | Skeleton-to-Content Fade | `FadeIn` | Client island loads resolved data (Checkout, Orders List, Order Confirmation, Order Detail). | Smooth 200ms opacity fade (`opacity: 0 -> 1`) prevents jarring visual content jumps after skeleton unmounts. | `checkout-view.tsx`, `orders-list-view.tsx` |
| **14.8** | Mobile Filter Drawer & Sheet Motion | `DrawerContent` | Open / dismiss facet drawer or cart drawer on mobile viewports (<1024px). | Smooth 300ms ease-out horizontal slide (`translate-x`) with backdrop fade; respects touch boundaries and safe-area insets. | `filter-drawer.tsx`, `cart-drawer.tsx` |
| **14.9** | Active Filter Chips Layout Reflow | `FilterChips` | Add or remove a faceted filter tag in search results. | Chips mount with gentle fade/scale spring; sibling search results reflow without layout shift (zero CLS). | Built in Phase 14.5 — results in `40` Group 16 |
| **14.10** | Cross-Page View Transitions | `Link` / Next.js | Navigate between listing, PDP, cart, and checkout. | Page cross-fade view transitions where supported by modern browsers; degrades gracefully to instant navigation. | Built in Phase 14.5 — results in `40` Group 16 |
| **14.11** | Card → PDP Image Morph | `ProductTile`, `PdpGallery` | Click a product card, then go back. | Card image morphs into the PDP gallery stage via View Transitions and back; instant with reduced motion or no support. | Built in Phase 14.5 — results in `40` Group 16; the Back morph is instant (App Router limit) |
| **14.12** | Optimistic Cart & Wishlist | `PdpBuyBox`, `CartLineItem` | Add to cart / change qty / save for later (also with `x-debug-delay: 3000`). | UI updates instantly; on failure rolls back and shows a toast; no double request. | Built in Phase 14.5 — results in `40` Group 16; wishlist deferred (`40` D3) |
| **14.13** | Rich Type-ahead & Shortcut | `SearchBar` | Type a query; press ⌘K or "/". | Suggestions show thumbnail + price; recent and trending searches when empty; shortcut focuses search. | Built in Phase 14.5 — results in `40` Group 16; trending on empty focus deferred |
| **14.14** | Mobile Sticky Buy Bar & Swipe Gallery | `PdpBuyBox`, `PdpGallery` | At 390px scroll past the buy box; swipe/pinch the gallery. | Sticky bottom add-to-cart bar appears; gallery swipes and pinch-zooms; 44px targets. | Built in Phase 14.5 — results in `40` Group 16 |
| **14.15** | Number Roll, Heart Burst & Scroll Reveal | `PriceTag`, wishlist button, rails | Change qty; toggle wishlist; scroll a rail into view. | Totals roll to new value; heart burst deferred (`40` D3); rails reveal once, subtly; all static with reduced motion. | Built in Phase 14.5 — results in `40` Group 16 |

---

### Group 15: Checkout Resiliency, Fault Injection & Offline Modes

| # | Scenario | Condition / Fault Injection | Expected Result | Verified Artifact / Test |
|---|---|---|---|---|
| **15.1** | Artificial Latency / Delay Injection | Inject `x-debug-delay: 3000` via checkout BFF. | Skeleton renders in exact final footprint with zero layout shift; interactive buttons display spinner and disable duplicate clicks. | `tmp/storefront/14c/01-delay-skeleton-1440.png`, `tmp/storefront/14c/01-delay-spinner-1440.png` |
| **15.2** | Upstream 500 / 503 / 429 Fault Injection | Inject `x-debug-fault: 500` and `429` through BFF, test Step 4 hold fault (500) and place fault (500). | UI catches error envelope, retains existing input/step state, presents distinct localized retry guidance; hold failure displays persistent Step 4/summary banner with "Try again" trigger without uncaught crash. | `tmp/storefront/14c/02-fault-500-1440.png`, `tmp/storefront/14c/02-fault-429-1440.png`, `tmp/storefront/14c/02-fault-hold-500-1440.png`, `tmp/storefront/14c/02-fault-place-500-1440.png` |
| **15.3** | True Offline Disconnection | DevTools network set to Offline. | UI detects `navigator.onLine === false`; disables order placement CTA; renders clear offline connection guidance; reconnecting reuses same Idempotency-Key. | `tmp/storefront/14c/03-offline-review-1440.png`, `tmp/storefront/14c/03-offline-reconnected-place-1440.png` |
| **15.4** | Double-Click Place Submission | Rapid double-click or Enter keypress on Place CTA. | `isPlacing` state immediately disables button and shows spinner; exactly one authorization and stock decrement occurs. | `tmp/storefront/14c/04-double-click-placing-1440.png` |
| **15.5** | Multi-Tab Concurrency Replay | Place in Tab A, then place same session in Tab B. | Tab B receives 200 replay (`isReplay: true`) and lands on Tab A's confirmation view without duplicate charge or "hold expired" error. | `tmp/storefront/14c/05-two-tabs-replay-1440.png` |
| **15.6** | Warehouse Stock Hold Expiration | Stock hold expires on Review step (`holdExpired = true`). | Countdown ring disappears; warning banner alerts buyer that hold has expired; CTA switches to "Hold items again" to renew warehouse hold. | `tmp/storefront/14c/06-hold-expired-banner-1440.png`, `tmp/storefront/14c/06-rehold-restored-1440.png` |
| **15.7** | Limited Stock Taken by Another Buyer | Offer stock emptied while buyer is on review step. | Re-holding or placing returns 409 `STOCK_UNAVAILABLE`; UI displays "Only N available" line-level callout with direct link to update cart. | `tmp/storefront/14c/07-stock-unavailable-1440.png` |
| **15.8** | Price / Tax Concurrency Conflict | Stale session total passed (`TOTAL_CHANGED` 409). | Alert banner presents old total -> new total update; refreshes session financial breakdown and enables buyer to place at confirmed amount. | `tmp/storefront/14c/08-total-changed-banner-1440.png` |
| **15.9** | Payment Decline Transition | Declined card (`pm_card_chargeDeclined`) simulation. | API returns 402 `PAYMENT_DECLINED`; UI re-opens Step 3 with localized decline toast; switching to approved card re-holds stock and places successfully. | `tmp/storefront/14c/09-payment-declined-return-1440.png`, `tmp/storefront/14c/09-payment-approved-confirmation-1440.png` |
| **15.10** | Session Expiry & Silent Token Refresh | Expire `sn_at` cookie on review step. | Place order triggers silent token rotation using `sn_rt` via BFF and succeeds; deleting `sn_rt` cleanly redirects to `/login?next=/checkout`. | `tmp/storefront/14c/10-session-silent-refresh-1440.png`, `tmp/storefront/14c/10-session-expired-redirect-1440.png` |
| **15.11** | Order Confirmation & Detail Errors | Upstream 500 or unknown order on confirmation / detail. | 500 renders user-friendly error with "Try again" action; unknown or unauthorized order returns localized 404 "Order not found" with view orders CTA. | `tmp/storefront/14c/11-order-error-500-1440.png`, `tmp/storefront/14c/11-order-not-found-1440.png` |
| **15.12** | Prefers-Reduced-Motion Emulation | Emulate `prefers-reduced-motion: reduce` in browser. | Accordion step transitions, countdown ring progress, and success checkmark burst remain static without animations. | `tmp/storefront/14c/12-reduced-motion-steps-1440.png`, `tmp/storefront/14c/12-reduced-motion-confirmation-1440.png` |
| **15.13** | Stock Hold Sweeper Background Job | Expired hold reservation TTL elapsed. | BullMQ sweeper job finds expired reservations, flips status to `released`, and decrements `stock.reserved` atomically within 1 minute. | `apps/workers/src/checkout/checkout-hold-sweeper.ts` |

---

## Changelog

- 2026-11-24 — Phase 14.5 closed; rows 14.9–14.15 point to `40` Group 16 for results.
- 2026-11-19 — Phase 14.5 build spec moved to `40-storefront-visual-refresh.md`; heart burst and card quick-add marked deferred (owner decisions D3, section 6.10).
- 2026-11-19 — Added "Buyer — UX polish roadmap": Phase 14.5 items (View Transitions, optimistic UI, rich type-ahead, mobile app feel, micro-delights) and later items with dependencies (personal rails, trust UI, tracking timeline, PWA; see `09` section 5.1). Planned UI test rows 14.11–14.15.
- 2026-11-19 — Phase 14c (Checkout Resiliency, Concurrency & Fault Sweep):
  - Executed 13-case resiliency sweep covering artificial latency (`x-debug-delay: 3000`), synthetic faults (500/503/429), true offline disconnection (`navigator.onLine === false`), double-click submission prevention, multi-tab session replay, warehouse hold expiration and re-hold, out-of-stock concurrency conflicts, price changes (`TOTAL_CHANGED`), payment decline recovery, silent cookie refresh and login redirect, order confirmation/detail error states, prefers-reduced-motion, and BullMQ hold release sweeper.
  - Verified outcomes with artifacts captured in `tmp/storefront/14c/` at 1440px and 390px viewports.
  - Added automated unit tests in `checkout-components.test.tsx` verifying cases 3, 4, 5, 6, and 10.
  - G2/G3 Polish: marked unbuilt motion items 14.9 and 14.10 as "Planned — Phase 14.5"; removed internal sub-order UUIDs from confirmation and order detail pages in favor of seller name and "Shipment 1 of N".

- 2026-11-19 — Phase 14b (Storefront Checkout UI, Order Confirmation, Order History & Motion):
  - Added UI Test Specifications Group 13 (Checkout Stepper & Order Placement Flow), Group 14 (Motion & Delight Micro-interactions), and Group 15 (Checkout Resiliency, Fault Injection & Offline Modes).
  - Implemented 4-step accordion checkout with guest auth gating, US address validation, per-seller shipping review, simulation payment cards, 15-minute stock hold countdown ring, and idempotent placement saga.
  - Server-rendered order confirmation with `SuccessCheckBurst` animation, buyer order history list (`/account/orders`) with cursor pagination, and order detail view with timeline.
  - Motion primitives integrated via isolated `@shopnetic/ui/motion` subpath using `LazyMotion` + `domAnimation` (~5 KB initial) rather than barrel bundling, honoring `prefers-reduced-motion` everywhere.
  - Remediated verification findings F1–F11: enforced Step 4 gating on order placement with active step summary advancement; refactored order confirmation and detail views to server shells with client islands fetching via BFF route handlers (`/api/orders/[orderNumber]`) to prevent cookie path / token refresh desync; added optional error fields to contracts `apiErrorSchema` and flattened payload reading; enforced >= 44px tap targets on all interactive controls; eliminated unbacked 256-bit SSL claims in favor of neutral secure checkout copy.

- 2026-11-19 — Phase 13: card brand link truncation moved onto the link itself (`block … truncate`); the inner inline span could not clip, so long brand names overflowed the card and caused horizontal scroll at 390 px. Row 12.6 gains the live overflow check and records the owner-approved tap-target exception for the card brand link.
- 2026-11-19 — Phase 13 Review Findings Polish (N1–N7): fixed brand link click bounding in ProductTile with `self-start w-fit max-w-full` and dropped vertical height padding (N1/N6); repointed `fx-merged-brand` seed fixture to `fx-no-aliases` with live products for canonical 308 redirect testing (N2); re-captured distinct verified screenshots for pdp-brand-link, brand-redirect-308, and resiliency-error-500 (N3); quoted filter value in `getBrandProductCount` (N4); wrapped brand `generateMetadata` in `try/catch` to ensure route error boundary renders styled `PublicError` on 500 (N5); added dedicated `catalog.brands.noProductsTitle` translation for brand empty states (N7).

- 2026-11-19 — Phase 13 Verification Polish: resolved verification findings B1–B15 across product card, brand directory, and brand pages. Fixed product card image clickability (raised overlay to `z-[1]`), prevented brand link overflow with `max-w-full truncate`, enforced >= 44px tap targets on jump bar letters and brand links, added dedicated 0-product brand copy (`catalog.brands.noProducts`), raised Meilisearch `maxValuesPerFacet` to 10000, propagated 503 errors on search failure instead of empty directory caching, added `isActive = true` filter and single-brand product count query, updated fallback meta titles, removed unused message keys, configured persistent seed fixture for merged brand (`fx-merged-brand` -> `fx-live-brand-1`), documented ISR 300s caching, and re-captured verified live artifacts in `tmp/storefront/13/`.
- 2026-11-19 — Phase 13 (Brand Directory & Brand Pages): implemented public storefront brand directory (`/[locale]/brands`) with sticky A–Z alphabet jump bar, active brand cards with live product counts from Meilisearch, brand detail pages (`/[locale]/brands/[slug]`) with brand header and `ListingResults` scoped to `{ kind: 'brand' }` (brand facet hidden), 308 permanent redirect for merged brands, 404 for deleted/inactive brands, `noindex` for 0-product brands, cross-linking from PDP and product cards, `sitemap.xml` inclusion, Schema.org `Brand` + `BreadcrumbList` JSON-LD, and loading/resiliency test sweeps.
- 2026-11-18 — Phase 12c (cart resiliency sweep): added Group 10.13–10.18 (cart mutation faults, slow qty save queueing, cross-tab 409, PDP add failures, live price/stock change rows, parallel revalidation). Cart BFF now forwards `x-debug-delay` / `x-debug-fault` outside production.
- 2026-11-18 — Phase 12b Verification Polish: resolved findings P1–P14 across storefront cart, mini-cart drawer and PDP buy bar. Mounted `<Toaster />` in storefront layout, corrected saved items parsing with `savedItemsEnvelopeSchema`, synchronized header badge and checkout gating during pending deletions, added IntersectionObserver and product thumbnail to mobile sticky buy bar, enforced >= 44px tap targets across all interactive buttons, implemented mobile sticky bottom checkout bar, removed unbacked buyer protection claim, localized all hardcoded copy and conditions, kept cart visible during offline mode with mutation disabling banner, debounced quantity stepper by 400ms, and added Idempotency-Key on Add to Cart.
- 2026-11-18 — Phase 12b (Shopping Cart Page, Mini-Cart Drawer & PDP Buy Bar): implemented full storefront cart experience covering Group 11 (scenarios 11.1–11.10) and Group 10 resiliency (10.9–10.12): desktop & 390px responsive cart views, multi-seller grouping with per-seller subtotals, stepper controls with `minQty`/`maxQty` clamping, mini-cart drawer triggered strictly on Add to Cart, mobile sticky buy bar (<768px, safe-area aware, z-30 beneath toasts), price drop "was $X" strikethrough, price increase action-required alert with jump review and accept action, unavailable items section, soft-deletion with 20s undo and keepalive beacon flush, saved for later management, Phase 14 checkout button gating, cart store external synchronization, and purge sweeper daily cron registration.
- 2026-11-18 — Phase 12a (Cart data model + API contracts): established PostgreSQL schema `cart` (`cart`, `cart_item`, `saved_item`, `cart_item_alert`, `outbox`), partial unique indexes for active cart & saved items, target check constraint on alerts, contracts in `@shopnetic/contracts/cart`, 10-line cap (D7), USD-only launch currency (D1), and path migration for `sn_rt` to `/api` with short-lived `sn_at` cookie.
- 2026-11-18 — Storefront Phase 11 (header search autocomplete): added Group 6b (suggestions/categories/products panel, debounce + abort, keyboard, screen-reader count, recent searches, department scope, mobile sheet, input limits) and Group 10.5–10.7 (engine down, slow engine → 504, offline).
- 2026-11-18 — Storefront Phase 10 (header completion): added Group 5b (session skeleton without layout shift, signed-out/in account menu, sign-in `next` return, minimal `/account` page, shared sign-out, pre-cart cart entry, 390px header, left mobile drawer, footer locale line + legal placeholders) and 10.8 (session read failure → signed-out header). Note: `sn_rt` is path-scoped to `/api/auth`, so per-viewer pages read the session client-side.
- 2026-11-18 — Finding F7 documentation: documented in Group 7.10 that when the PDP promotional countdown reaches 0 without a page reload, the countdown line hides cleanly while the displayed price updates on subsequent page reload or navigation.
- 2026-11-18 — Storefront Phase 9 (PDP Buy Box "Sale ends" UTC alignment & countdown): updated Group 7.10: formatted "Sale ends {date}" with explicit `timeZone: 'UTC'` to align with schema `priceValidUntil` and prevent SSR/hydration mismatch near UTC midnight; added client-side transition to relative countdown ("Ends in {hours}h {minutes}m") when < 48h away, auto-updating every minute and hiding at 0.
- 2026-11-18 — Storefront Phase 6 (Listing stream deep link & relative hard cap): updated Group 6.13 and 6.14: retained numbered `<Pagination>` on deep links (`initialPage > 1`) until further streaming (`page > initialPage`), added "Back to page 1" banner linking to page 1 via `t('backToFirst')`, corrected auto-load scroll range documentation to pages 3–4, and enforced relative hard cap `page - initialPage + 1 >= 10`.
- 2026-11-18 — Storefront Phase 9 (Buy-box recalculation on sale transition & card price reversion): updated Group 9.3b: worker sweeper now executes `recalculateBuybox` prior to enqueuing search upserts (`attempts: 3` with backoff) and guards watermark progression; verified listing card reverts from expired sale price ($14.03) to real active winner ($15.35).
- 2026-11-18 — Storefront Phase 9 (Sale-window correctness & search freshness): updated Group 7.10 (visual "Sale ends {date}" under discounted offer in PDP buy box), Group 9.3 (ISO `YYYY-MM-DD` `priceValidUntil` in `Product` JSON-LD for active sales), and added Group 9.3b (automated sale-window transition detection and background worker index freshness).
- 2026-11-17 — Storefront Phase 8 (Search freshness & shop SQL grouping): added Group 8.6b (seller status transition and search index freshness with `reindex_seller`) and 8.9 (PostgreSQL CTE `product_best_offers` with `DISTINCT ON` and outer sorting).
- 2026-11-17 — Storefront redesign phase 6 (Load more & auto-load): added Group 6.13 and 6.14 (BFF `/api/search` proxy, progressive `ListingGridStream`, auto-load scroll sentinel, hard cap at page 10, inline retry with offline detection, and `sessionStorage` back-navigation restoration).
- 2026-11-17 — Storefront redesign phase 4 (shop page): rewrote Group 8 (store header, this shop's prices on cards, in-store search, shop-safe sorts/filters, approved-only shops, Store JSON-LD, phone layout); 10.2d added (search down → database-backed grid).
- 2026-11-17 — Storefront redesign phase 3 (PDP): rewrote Group 7 (server-resolved default/`?v=` variant, picker that keeps other choices and jumps to the closest combination, seller axis order, variant gallery with magnifier/viewer/video, buy box with sale price and other sellers, safe rich-text description, related rail, phone layout, 404); 9.3 now describes the variant-accurate `Product`/`Offer` JSON-LD; 10.2c added (product API failure is an error, not a 404).
- 2026-11-17 — Storefront redesign phase 2 (search + category listings): rewrote Group 6 (one card per product, link-based facets, OR brand filter, price filter, chips, sort, numbered pagination, category tree, 308 path redirect, real 404s, zero-results, mobile drawer); 9.4 widened to filtered/deep pages and 9.5 added (category BreadcrumbList/ItemList, escaped JSON-LD); Group 10 now records the removal of route-level `loading.tsx`, the keyed listing skeleton and the search-unavailable error state.
- 2026-11-17 — Storefront redesign phase 1 (shell + home): rewrote Group 5 for the new dark header with department-scoped search, teal department strip, hero band, department cards, carousel rails, product tile, seller band and footer, plus brand-colour parity and the centered auth card; Group 10 now covers the route skeleton and rails-failure vs empty-catalog.
- 2026-11-13 — Added UI Tests Specification (Storefront Discovery, Catalog Browsing & PDP) covering Groups 5–10: Home merchandising rails, Meilisearch full-text search with dynamic facets, category tree browse, PDP media gallery with variant option picker and disabled Buy-Box Add-to-Cart gate, public seller profile, XML sitemap, robots.txt, Schema.org JSON-LD, and network/fault resiliency.
- 2026-10-09 — Added UI Tests Specification (Buyer Auth & Onboarding) covering registration, Mailpit verification, login with cookie rotation, unverified account guidance, and resiliency.
- 2026-08-31 — Initial draft.
