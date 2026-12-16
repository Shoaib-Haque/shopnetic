# 10 — SEO Strategy

Status: DRAFT
Related: `09-frontend-architecture.md`, `14-caching-strategy.md`,
`24-i18n-localization.md` (locale routing, hreflang), `28-page-loading-and-rendering.md`
(crawlable pagination vs infinite scroll)

SEO is a hard requirement (organic traffic is a marketplace's cheapest
acquisition channel). This file is the rulebook.

## 1. Rendering rules per page type

| Page | Strategy | Cache | Indexable |
|------|----------|-------|-----------|
| Home | ISR (revalidate ~5m) | CDN | yes |
| Category / browse | ISR + on-demand revalidate on catalog events | CDN, vary on path only (not on every facet combo) | yes (canonical = clean category URL) |
| Product detail (PDP) | ISR + on-demand revalidate on product/price/stock events | CDN | yes |
| Seller storefront | ISR | CDN | yes |
| Search results | SSR, `no-store` | none | `noindex, follow` (thin/duplicate) |
| Faceted category (filters applied) | SSR | none | `noindex, follow` unless a curated facet page |
| Cart / checkout / account / seller / admin | SSR `no-store` | none | `noindex, nofollow` |
| Static (about, help, policies) | SSG | CDN | yes |

**Faceted navigation control** is the classic marketplace SEO trap:
- Canonical tag on filtered category pages → the base category URL.
- `noindex, follow` on arbitrary filter combinations.
- Promote a *small curated set* of high-value facet pages (e.g.
  `/c/shoes/running`) to real indexable pages with unique copy.
- `rel="next"/"prev"` deprecated by Google; rely on canonical + internal links;
  keep pagination crawlable (real `<a href>`), not JS-only.

## 2. URL design

- Human, stable, lowercase, hyphenated: `/p/nike-air-zoom-pegasus-41`,
  `/c/electronics/laptops`, `/s/acme-store`.
- Slug is immutable-ish; on change, **301** old → new; keep a slug-history table.
- No tracking params in canonical; strip `utm_*` server-side for canonical.
- Trailing slash policy: pick one (no trailing slash), enforce with redirect.
- IDs not required in URL; if used, keep slug primary and 301 id-only forms.

## 3. Metadata (Next `generateMetadata`)

Per PDP/category/seller: unique `<title>` (≤ 60 chars, pattern
`{Product} — {Brand} | Shopnetic`), `meta description` (≤ 155, generated from
product summary, deduped), canonical, Open Graph (title, description, image,
`og:type=product`), Twitter card, `robots` directives per table above.

## 4. Structured data (JSON-LD, server-rendered)

| Page | Schema |
|------|--------|
| PDP | `Product` + `Offer`(s) (price, availability, condition, priceValidUntil, shippingDetails), `AggregateRating`, `Review`, `Brand` |
| PDP | `BreadcrumbList` |
| Category | `BreadcrumbList`, `ItemList` (product links) |
| Seller | `Store`/`Organization` + `AggregateRating` |
| Site | `Organization` + `WebSite` with `SearchAction` (sitelinks search box) |
| Help articles | `FAQPage` / `Article` where apt |

**PDP status (2026-11-18):** title `{Product} — {Brand} | Shopnetic`,
description = the product description's text (≤ 155 chars), canonical =
`/{locale}/p/{slug}` for every `?v=` URL, OG image = the selected variant's
first image (`og:type` stays `website` — Next's metadata API has no `product`
type). JSON-LD: `Product` for the variant on screen (`sku`, its images, one
`Offer` per seller with decimal `price`, `availability`, `itemCondition`,
`seller`; `priceValidUntil` emitted as `YYYY-MM-DD` whenever an offer's
promotional sale is currently active; `aggregateRating` only when reviews
exist) + `BreadcrumbList`, all through the escaping `JsonLd` helper.
In the buy box, active promotional sales display a visual "Sale ends {date}"
caption matching `saleEndsAt` (formatted with explicit UTC matching JSON-LD `priceValidUntil`;
transitions client-side to relative countdown "Ends in {hours}h {minutes}m" when < 48h away,
auto-updating once a minute and hiding at 0). Adaptive HLS/DASH video playback and seller
offer-owned media are deferred (blocked on transcoding pipeline output and
seller offer-media upload pipeline). `shippingDetails` and `Review` are not
emitted yet (no data). An API outage renders a 500, never a 404 (section 10).

**Shop status (2026-11-17, updated 2026-11-18):** `/shop/{slug}` emits `Store` (name, url,
description, logo/image when set, `address.addressCountry`) + `BreadcrumbList`;
`AggregateRating` waits for seller reviews. Title `{Shop} | Shopnetic`,
description from the shop description (≤ 155). Clean shop URL (page 1, unfiltered) indexable;
paginated pages (`?page=2+`) and in-store search/filters emit self-referencing canonicals with
`robots: { index: false, follow: true }` (`noindex, follow`); unapproved shops 404.

Rules: only mark up content visible on the page; keep prices/availability
accurate (feeds Google Merchant-style rich results); validate in CI with a
schema linter.

## 5. Crawl & index infrastructure

- **XML sitemaps**, segmented and indexed:
  `sitemap-index.xml` → `sitemap-products-{n}.xml` (≤ 50k URLs / ≤ 50MB each),
  `sitemap-categories.xml`, `sitemap-sellers.xml`, `sitemap-static.xml`.
  Generated from DB, regenerated on a schedule + incremental on publish events.
  Include `lastmod`. Submit via Search Console + `robots.txt` reference.
- **`robots.txt`**: allow catalog; disallow `/cart`, `/checkout`, `/account`,
  `/api`, `/search` (or allow search but rely on noindex), seller/admin subdomains
  fully disallowed. Reference sitemap index.
- **HTTP status hygiene**: real 404 for missing products (not soft-200);
  410 for permanently removed; 301 for slug/category moves; 200 only for live.
- **Discontinued product page**: keep the URL live with `Product` +
  `availability: Discontinued`, show alternatives/other offers — don't 404 away
  accumulated link equity unless truly gone.
- **Out-of-stock**: stay indexable, structured data `availability:
  OutOfStock` (or BackOrder), show restock/alternatives.
- Internal linking: breadcrumbs, related products, "more from this seller",
  category cross-links, HTML sitemap page for humans.

## 6. Internationalization SEO (future-proof now)

- Locale in path (`/en/...`, `/de/...`) when multi-locale lands; single locale
  now at root but code the route group so it's a config flip.
- `hreflang` cluster + `x-default` per translated URL.
- Per-locale sitemaps; currency/price localized; translated metadata & JSON-LD.

## 7. Performance = ranking (Core Web Vitals)

Budgets enforced (see `09` section 7). LCP image `priority` + preload; fonts subset +
preload; no CLS (reserved media/ad slots); minimal blocking JS; edge SSR; HTTP/2
or /3; `Cache-Control` + CDN for public pages. Monitor field data (CrUX / RUM),
not just lab.

## 8. Content & duplication

- Canonical always self-referential on the preferred URL.
- Same product sold by many sellers = **one** PDP (canonical), seller offers are
  sections, not separate URLs.
- Manufacturer-copy duplication: encourage/augment unique descriptions; add
  Q&A, reviews, spec tables to increase unique content.
- Pagination pages: `noindex,follow` beyond page 1 OR self-canonical with unique
  intro — decide per template; never canonical page N → page 1.
  *Intentional strategy note (Finding F8):* While standard SEO guidelines caution against pairing self-referencing canonicals with `noindex`, this combination (`self-canonical + noindex, follow`) is intentional for now across category and seller storefront paginated views (`?page=N` where N >= 2). It allows search crawlers to discover and follow product links into deep listing pages while preventing thin, duplicate paginated card grids from polluting search engine indexes. This decision will be revisited when category pages transition to full multi-page indexing.
  **Decided for category listings (2026-11-17):** page 2+ is `noindex,follow`
  with a self-canonical (`/c/…?page=N`); any filter or query → `noindex,follow`
  with canonical = clean category URL; the clean page 1 is `index,follow`.
  Category paths are validated against the tree: unknown slug → real 404,
  leaf-only or wrong-parent path → 308 to the one canonical path (query kept).
  **Decided for shop listings (2026-11-18, Finding A9):** identical rule applies
  to seller storefronts (`/shop/{slug}`). Page 1 without active filters or search query is
  `index: true, follow: true` with clean canonical (`/shop/{slug}`). Paginated pages
  (`?page=N` where N >= 2) emit self-referencing canonicals (`/shop/{slug}?page=N`)
  paired with `robots: { index: false, follow: true }` (`noindex, follow`). Any active
  facet filters or in-store search queries emit `noindex, follow`. This preserves crawler
  product discovery and deep link equity across paginated offers while preventing thin,
  duplicate paginated listing cards from polluting search engine indexes.
- Thin seller stores / empty categories: `noindex` until they have content.
- Absolute URLs via `metadataBase`: `apps/storefront/src/app/layout.tsx` exports `metadataBase` configured from `serverEnv.NEXT_PUBLIC_SITE_URL` so all relative canonical paths and OpenGraph tags resolve to absolute URLs across Home, Category, PDP, and Shop pages.

## 9. Monitoring

- Google Search Console + Bing Webmaster: coverage, enhancements (Product,
  Breadcrumb), CWV, manual actions, sitemap status.
- Log-file / crawl-budget analysis quarterly: where Googlebot spends time
  (kill crawl traps).
- Alerts on: sudden index drop, spike in 404/5xx to Googlebot, canonical
  mismatch, structured-data errors, robots.txt fetch failure.
- Pre-deploy checks in CI: metadata present, canonical present, JSON-LD valid,
  no `noindex` on money pages, sitemap builds.

## 10. Anti-patterns to forbid (lint / review checklist)

- Client-only rendering of primary content on indexable pages.
- Infinite scroll with no crawlable pagination fallback.
- `noindex` accidentally shipped on PDP/category (CI guard).
- Blocking JS/CSS needed for main content in `robots.txt`.
- Session IDs / filter combos in canonical URLs.
- 302 where 301 is meant.
- Soft 404s (200 status on "not found" content).

---

## Changelog

- 2026-12-16 — The home page is rendered per request (`49` CM-T49); its data other than slots stays cached. One `h1` also with curated hero pictures; the first picture is loaded eagerly with high priority.
- 2026-11-18 — Finding F8 documentation: clarified pagination rationale noting that self-canonical + noindex,follow on page 2+ is intentional for current catalog phase, to be revisited when category pages transition to full multi-page indexing.
- 2026-11-18 — Finding A9 documentation: documented shop and category pagination SEO strategy — self-referencing canonicals (`?page=N`) paired with `robots: { index: false, follow: true }` (`noindex, follow`) on `page >= 2` and filtered views to allow deep link crawling without indexing thin paginated result sets.
- 2026-11-18 — Storefront Phase 9: Added Section 4 details for PDP "Sale ends" countdown (client-side render after SSR first paint with UTC date; auto-updating once a minute and hiding at 0).
- 2026-11-17 — Storefront Phase 8: Added Section 4 Shop status metadata (`Store` schema, `BreadcrumbList`, indexable clean URL, `noindex, follow` on search/filters).
