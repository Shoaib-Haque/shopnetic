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
| Escalate to platform | Adds Service Admin to thread. |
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
Group 6: Full-Text Search & Faceted Category Browsing
Group 7: Product Detail Page (PDP), Buy-Box Card & Variant Picker
Group 8: Public Seller Storefront & Merchant Directory
Group 9: SEO Infrastructure, Dynamic Sitemap & Schema.org JSON-LD
Group 10: Network, Loading & Synthetic Fault Resiliency Tests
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

---

#### Group 7: Product Detail Page (PDP), Buy-Box Card & Variant Picker

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **7.1** | PDP Media Gallery & Magnifier | Media viewer (`/en/p/:slug`) | Navigate to `/en/p/classic-cotton-tee`. | Renders primary image with interactive hover zoom lens and thumbnail carousel below; falls back gracefully to placeholder SVG when media is unset. | `tmp/storefront/04-pdp.png` |
| **7.2** | Dynamic Variant Option Picker | Variant attributes | Click color swatch ("Black", "White", "Blue") and size ("S", "M", "L"). | Updates URL with `?variant=<id>`; synchronously switches active SKU, stock status, and Buy-Box pricing without full page reload. | `tmp/storefront/04-pdp.png` |
| **7.3** | Winning Buy-Box Display | Buy-Box winner card | Inspect right-column purchase action box. | Displays winning merchant name ("Apex Sellers"), price ($16.99 with strikethrough original price if on sale), stock availability ("In Stock"), and estimated handling time. | `tmp/storefront/04-pdp.png` |
| **7.4** | Disabled Add to Cart Gate | Order CTA button | Inspect "Add to Cart" and "Buy Now" buttons. | Buttons are disabled (`aria-disabled="true"`); prominently features an amber "Ordering coming soon" badge; prevents unauthorized cart/checkout attempts. | `tmp/storefront/04-pdp.png` |
| **7.5** | Collapsible Competitor Offers | "Other Sellers" section | Expand "Other Sellers on Shopnetic" drawer below Buy Box. | Lists alternative merchant offers with price, seller rating, and stock condition without navigating away from the page. | `tmp/storefront/04-pdp.png` |

---

#### Group 8: Public Seller Storefront & Merchant Directory

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **8.1** | Seller Profile & Header | Shop page (`/en/shop/:slug`) | Navigate to `/en/shop/apex-sellers`. | Displays seller trade name, verified merchant badge, store avatar/banner, and member since date. | `tmp/storefront/05-seller-shop.png` |
| **8.2** | Active Merchant Listings Grid | Shop inventory grid | Inspect product listings below profile. | Renders grid of all active products and variants offered by this seller with direct links to respective PDPs. | `tmp/storefront/05-seller-shop.png` |

---

#### Group 9: SEO Infrastructure, Dynamic Sitemap & Schema.org JSON-LD

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **9.1** | Dynamic XML Sitemap | Route (`/sitemap.xml`) | Fetch `/sitemap.xml`. | Returns valid XML `<urlset>` containing canonical URLs for home, public categories, and published products with priority and changefreq tags. | `tmp/storefront/01-home.png` |
| **9.2** | Search Engine Robots.txt | Route (`/robots.txt`) | Fetch `/robots.txt`. | Allows indexing of public routes while disallowing `/api/`, `/account/`, `/cart/`, `/checkout/`, and `/*/search`; links to Sitemap URL. | `tmp/storefront/01-home.png` |
| **9.3** | Schema.org Structured Data | PDP JSON-LD tag | Inspect HTML source of `/en/p/classic-cotton-tee`. | Renders embedded `<script type="application/ld+json">` with Schema.org `Product` and `Offer` schema, including name, sku, brand, price, currency, availability, and seller info. | `tmp/storefront/04-pdp.png` |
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
| **10.3** | Synthetic 500 Server Fault | Inject `x-debug-fault: 500` on catalog API routes. | Next.js public error boundary (`error.tsx`) catches error gracefully and displays user-friendly "Something went wrong" message with a working "Try again" retry button. | `tmp/storefront/01-home.png` |
| **10.4** | Complete Offline Mode | DevTools network set to Offline. | UI preserves rendered shell and displays localized offline connection guidance. | `tmp/storefront/01-home.png` |

---

## Changelog

- 2026-11-17 — Storefront redesign phase 2 (search + category listings): rewrote Group 6 (one card per product, link-based facets, OR brand filter, price filter, chips, sort, numbered pagination, category tree, 308 path redirect, real 404s, zero-results, mobile drawer); 9.4 widened to filtered/deep pages and 9.5 added (category BreadcrumbList/ItemList, escaped JSON-LD); Group 10 now records the removal of route-level `loading.tsx`, the keyed listing skeleton and the search-unavailable error state.
- 2026-11-17 — Storefront redesign phase 1 (shell + home): rewrote Group 5 for the new dark header with department-scoped search, teal department strip, hero band, department cards, carousel rails, product tile, seller band and footer, plus brand-colour parity and the centered auth card; Group 10 now covers the route skeleton and rails-failure vs empty-catalog.
- 2026-11-13 — Added UI Tests Specification (Storefront Discovery, Catalog Browsing & PDP) covering Groups 5–10: Home merchandising rails, Meilisearch full-text search with dynamic facets, category tree browse, PDP media gallery with variant option picker and disabled Buy-Box Add-to-Cart gate, public seller profile, XML sitemap, robots.txt, Schema.org JSON-LD, and network/fault resiliency.
- 2026-10-09 — Added UI Tests Specification (Buyer Auth & Onboarding) covering registration, Mailpit verification, login with cookie rotation, unverified account guidance, and resiliency.
- 2026-08-31 — Initial draft.
