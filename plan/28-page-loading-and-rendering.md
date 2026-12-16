# 28 — Page Loading & Rendering Strategy

Status: DRAFT
Related: `09-frontend-architecture.md`, `10-seo-strategy.md`, `27-merchandising-and-ranking.md`, `CODING-RULES.md` section C/section E

How each page type loads: what renders first, what streams in, how lists paginate,
and how "sections only appear if they have data".

## 1. Global approach

- **Server-render the meaningful content**, stream the rest (Next App Router +
  React Suspense). The user sees product name, image, price fast; heavier
  sections fill in.
- **One skeleton per streamed region**, shaped like the final content → no layout
  shift (CLS budget `09` section 7).
- **Progressive, not blocking**: a slow "related items" query must never delay the
  buy box.
- Client JS is for interaction only; navigation between pages keeps server
  rendering (`CODING-RULES.md` section C).

## 2. Product Detail Page (PDP) — progressive sections

Render order (each later group in its own `<Suspense>` boundary, streamed):

| Priority | Region | Data source | Notes |
|----------|--------|-------------|-------|
| **1 — in initial HTML, blocking** | Breadcrumbs, title, brand, primary image (LCP), price / buy-box, variant pickers, rating summary, key attributes, primary CTA, canonical + metadata + `Product`/`Offer` JSON-LD | Single server fetch `getProductView(slug, variantId)` from the PDP read model (denormalized, `26` section 3) | Must be fast: read model is pre-joined; target TTFB `20` section 1. Above-the-fold is complete without JS. |
| **2 — streamed, high** | Full image/video gallery (beyond first image), full description, spec table, delivery/returns panel | Same read model / lazy media list | Gallery thumbnails lazy; first image `priority`. |
| **3 — streamed** | Reviews & ratings (first page), Q&A | Reviews service | Paginated; "see all" → own route or client load-more. |
| **4 — streamed, low** | "Customers also viewed", "Also bought / frequently bought together", "Related to this item", "More from this seller", "Compare similar" | `product_related` read model (`27` section 7) — precomputed, fast | Each its own boundary; independent failure (one erroring section shows nothing, page fine). |
| **5 — client, after hydration** | "Recently viewed" (personal), live stock ticker, "N people viewing", personalized re-rank of section 4 | Client fetch / realtime (`15`) | Never blocks; hydrates in. |

- **Variant change** (pick a color): updates price, gallery, stock, buy-box via a
  client action that refetches just the variant slice (or uses already-loaded
  variant data) — **no full page reload**, URL updated to `?v=` via
  `history.replaceState` / router `replace` (shallow). Gallery swap uses the
  media-resolution rules in `26` section 5.
- **Deep link `?v=`**: server resolves the variant and renders section 1 for it
  directly (SEO-accurate).

**Status (2026-11-17, storefront redesign phase 3):** group 1 is one blocking
server fetch (no Suspense around it) and complete without JS — breadcrumbs,
title, brand, the selected variant's first image (`fetchPriority=high`),
picker (real `?v=` links), buy box, canonical, metadata, `Product` +
`BreadcrumbList` JSON-LD. Variant change is client state +
`history.replaceState` (no server round-trip, no history entry); all variants
and media are sent once with the page. Gallery, description and details render
in the same response (data is already there). Group 4 has one rail ("More in
<category>", own `<Suspense fallback={null}>`, failure/empty → nothing). Not
built: reviews/Q&A (group 3), the `sections` descriptor (section 3 — each
optional block simply checks its own data), the mobile sticky add-to-cart
bar (cart not built). Reading `?v=` makes the PDP dynamic; the product fetch
itself stays cached (`revalidate: 60`, tag `product:<slug>`). An API failure
throws to the error boundary (500), never `notFound()`.

## 3. Optional sections — "no data, no section"

Not every product has a spec table, videos, Q&A, size chart, "frequently bought
together", etc.

- `getProductView` returns a `sections` descriptor: which sections have content
  (`{ description: true, specs: false, videos: true, qa: false, alsoBought: true, … }`).
- The page renders a section **only if** its flag is true. No empty heading, no
  "No data available" placeholder, no reserved empty space.
- Streamed sections (group 4) that resolve to an empty list render **nothing**
  (the Suspense fallback is replaced by empty → collapse the boundary).
- Order of present sections is fixed; absent ones are skipped, siblings move up.
- Admin/seller PDP preview shows which optional sections are missing so they can
  fill them (drives completeness score in `27` signals).

## 4. Listing pages (category, search results, "see all")

Hybrid pagination — SEO-safe first, then progressive:

1. **First page: SSR**, real content in HTML, with **real `<a href>` numbered
   pagination** in the markup (crawlable, `10` section 1/section 10) even though it's visually
   secondary.
2. After the first page, a **"Load more" button** appends the next page (client
   fetch, keeps scroll position, updates URL `?page=` via shallow replace).
3. After 1–2 manual "Load more", switch to **auto-load on scroll** (Intersection
   Observer) for a bounded number of additional pages (actual range: pages 3–4 auto-load; page 1 requires manual click to reach page 2, and page 5+ returns to manual "Load more").
4. **Hard stop** at a relative cap (config, e.g. **10 streamed pages / ~240 items**, `page - initialPage + 1 >= 10`): show
   "Showing 240 of 5,312 — refine your filters or go to page N" with a link to
   deeper numbered pages (still server-rendered, still crawlable). On deep links (`?page=N` where `initialPage > 1`), a "Back to page 1" banner is displayed at the top, and the numbered `<Pagination>` is kept visible below the stream while on `initialPage` so shoppers can jump across pages (hidden once subsequent pages are streamed to avoid showing a stale active page indicator). Prevents
   infinite-scroll perf death + crawl traps.
5. **Back navigation** restores scroll position and already-loaded items
   (cache the list in `sessionStorage` keyed by the URL, or Next's router cache).
6. Each product card: image lazy (except first row `priority`), fixed aspect
   ratio box (no CLS), skeleton grid while a page loads.
7. Facet change / sort change = new query = back to step 1 (fresh SSR-ish load,
   `no-store` for search, ISR for clean category — `10`).

**Status (2026-11-18, storefront redesign phase 6 & review):** steps 1 through 5 and 7
are built — SSR first page with real numbered `<a href>` pagination that keeps
every filter (steps 1, 7); progressive client "Load more" button on page 1,
auto-load on scroll for pages 3–4 (steps 2, 3) backed by `/api/search` BFF proxy;
relative hard cap at 10 streamed pages (`page - initialPage + 1 >= 10`) with link to deeper server pages (step 4);
deep link support on `?page=N` retaining numbered `<Pagination>` while on initial page (hiding once streamed) and adding "Back to page 1" banner (reusing `t('backToFirst')`);
`sessionStorage` back-navigation restoration (step 5); and inline retry banner
with offline detection on network failure. Each facet/sort/query change remounts
`<Suspense key={url}>` around the results so the listing skeleton replaces stale
rows immediately. The page shell (title, breadcrumbs) is never inside that
boundary, and the public route group deliberately has **no** `loading.tsx`:
a route-level Suspense commits a 200 before `notFound()` / `permanentRedirect()`
can set 404 / 308 (soft 404s, `10` section 10) and would wrap PDP primary content
(section 9).

## 5. Home / landing page

- **Shell + first 1–2 rails SSR** (hero/campaign + `trending`/`for_you`) in the
  initial HTML.
- Remaining rails each in a `<Suspense>` boundary, **streamed** — each rail is an
  independent server fetch of its candidate generator (`27` section 4), so a slow rail
  doesn't hold the page.
- Rails with no candidates render nothing (section 3 rule).
- Personalized rails for signed-in users render server-side per request
  (`no-store`, short per-user memo); anon rails come from the short-TTL cached
  slice.
- Horizontal rail contents lazy-load off-screen items on scroll within the rail.

## 6. Cart / checkout / account

- `no-store`, SSR the current state, minimal streaming (these are small).
- Cart: server-render lines + totals; quantity/remove are client actions with
  optimistic update + rollback (`CODING-RULES.md` section E2) and server re-price.
- Checkout steps: server components per step; the interactive bits (address form,
  payment element) are client leaves; never block a step on an optional lookup
  (e.g. "estimated delivery" streams in).

## 7. Images & media

- `next/image` everywhere; responsive `sizes`; AVIF/WebP; **LQIP/blur placeholder**
  from a stored tiny base64 or a blurhash on `media_asset`.
- LCP image (`priority`, preloaded): first gallery image on PDP, hero on home,
  first card row on listings.
- Everything else lazy, with a reserved box (width/height or aspect-ratio) so
  nothing shifts.
- Video: poster image first, `preload="none"`, play on interaction.
- Variant gallery swap: preload the selected variant's first image on swatch
  hover/focus for instant switch.

## 8. Prefetch & perceived speed

- Prefetch likely next navigations (Next `<Link>` prefetch on viewport/hover) for
  category → PDP and pagination.
- Optimistic route transitions with a top progress bar; keep the old page
  interactive until the new one is ready (`loading.tsx` per segment as fallback).
- Skeletons match final layout; avoid spinners for full-page loads (skeleton),
  use spinners for in-place actions (`CODING-RULES.md` section E4).

## 9. Budgets & guardrails (enforced, `09` section 7)

- Above-the-fold PDP/home/category usable without JS.
- No `<Suspense>` boundary may wrap primary content (title/price/first image).
- Streamed section count per page kept sane (≤ ~6) to limit connection overhead.
- Infinite scroll always has the hard cap + crawlable deep pagination.
- Lighthouse-CI gate on LCP/INP/CLS per template; a PR that regresses a template
  fails.

## 10. Back-office (admin / seller) list & tree pages

Different constraints from the storefront: no SEO, no anonymous traffic, data is
`no-store` (`14` section 2), and the surfaces are list/tree/detail CRUD, not
content pages. The rules:

- **First load → skeleton shaped like the rows** (not a spinner, not a blank
  panel), `CODING-RULES.md` section E4. The skeleton lives with the feature
  (`CategoryListSkeleton`) and is built from the shared `<Skeleton>` primitive
  (`@shopnetic/ui`) — a pulsing token-coloured block.
- **Filter / tab / segment change is a new first load.** Switching a list's
  Active/Archived/All tabs (or any control that swaps the dataset) clears the
  old rows and shows the skeleton again. Leaving the previous selection's rows
  frozen on screen while the new set loads reads as "nothing happened" or, worse,
  as wrong data under the new label. Implemented as a `useEffect` keyed on the
  filter value alone.
- **Post-mutation refresh keeps the rows.** After a create / update / delete /
  reorder, the list re-fetches in place — no skeleton flash. This is a
  same-dataset background refresh, the one case section E4 says *not* to blank.
  The distinction is the effect key: filter-change resets, `resync()` does not.
- **In-place actions → spinner on the control** (`Button` `loading` prop), never
  a page-level skeleton. Save, delete, restore, undo.
- **Client-side search shows no loading state.** Where a list filters over an
  already-loaded dataset (Categories search ranks in memory), typing hits no
  network — no spinner, no skeleton, results update on the debounce.
- **Optimistic mutations roll back visibly** (`CODING-RULES.md` section E2):
  drag-reorder applies to local state on drop, a failed request restores the
  pre-drop snapshot + an error toast; a second interaction during an in-flight
  request is queued (latest wins), not dropped.
- **Undo toasts follow the one-at-a-time convention** (`CODING-RULES.md`
  section G9): a second action's toast replaces the first still on screen. Rapid
  repeat actions (double drag before reading the first toast) therefore lose the
  earlier undo — accepted; a toast queue is not worth the complexity for that
  window.

**Verifying these:** the dev-only `DEV_RESPONSE_DELAY_MS` flag on the API
(`apps/api/README.md` "Dev shortcuts"; env + `x-debug-delay` header +
`DEV_RESPONSE_DELAY_ROUTES` glob) injects artificial latency so every
waiting/loading/optimistic state is actually observable on a fast local setup.
DevTools network throttling stays the tool for asset / cold-page loads. The
Categories page had a full pass on 2026-09-09; the project-wide sweep of the
other back-office surfaces is still pending.

## Changelog

- 2026-12-16 — Campaign page (`49`): its `loading.tsx` is removed (it gave a soft 404, section 4); the product part has its own `<Suspense>` after `notFound()`.
- 2026-12-16 — Home (`49` CM4): rendered per request. Slots are loaded with the other home data, at most 2 seconds and 60 seconds old; a failure gives today's hero and rails. The first hero picture is eager, the others lazy, all with a fixed aspect ratio.
- 2026-11-17 — Section 2: status of the PDP build (blocking group 1, client variant switching via `replaceState`, related rail as the only streamed section, what is not built).

- 2026-08-31 — Initial draft.
- 2026-09-09 — Added section 10 (back-office list/tree loading states) from the
  Categories time-related UI pass: skeleton on first load *and* on filter/tab
  change, in-place refresh keeps rows, client-search has no loading state,
  optimistic rollback + one-at-a-time toasts. `DEV_RESPONSE_DELAY_MS` is how
  these are verified.
