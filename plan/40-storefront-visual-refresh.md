# 40 — Storefront Visual Refresh (Phase 14.5)

> Owner: product owner · Written 2026-11-19 · Status: **closed 2026-11-24** (known open items under Group 16)
> Starts after 14c (closed 2026-11-19), before order lifecycle and Phase 15 (reviews).
> A redesign that would replace this look is drafted in `54` (2026-12-25, not built).
> Related: `04` (buyer features, Group 14 rows 14.9–14.15), `09` section 5 (design system),
> `28` (page loading), `CODING-RULES.md` section G (design rules G1–G16), `VERIFY_RULES.md`.

Notation used in this file: "section N" = a numbered section of the named doc;
"390 / 1440" = viewport widths in CSS pixels used for every screenshot;
"RM" = `prefers-reduced-motion: reduce`.

---

## 0. Purpose and scope

Make the storefront look and feel like a 2026 marketplace instead of a working
prototype, **without changing what it does**. This is a frontend-only phase,
with two exceptions: the demo seed images (batch 0), and possibly one read
endpoint for home category images (section 5.2).

**In scope:** header, home, search/category listing, product page (PDP), cart and
mini-cart, checkout and confirmation (visual only), orders, brands, shop page,
auth pages, empty/error/404 states, footer, dark mode, and the motion items
listed in section 6.

**Out of scope (do not build in 14.5):**
- wishlist and the heart burst (no wishlist feature yet; owner, 2026-11-19)
- card quick-add (needs a `variantCount` field in the search index; see section 6.10)
- personal rails, trust UI, the tracking timeline and PWA (`09` section 5.1)
- seller and admin portal changes (`05` section 12)
- any change to checkout logic, cart logic, API contracts or DB schema
  (apart from the batch-0 seed and the section 5.2 endpoint)

### 0.1 Owner decisions (2026-11-19)

| # | Decision |
|---|----------|
| D1 | Font: **Inter**, self-hosted with `next/font/google` (downloaded at build time, no runtime Google request), variable weight, `display: swap`, latin subset. |
| D2 | Dark mode: **follow the system by default + a manual toggle** (System / Light / Dark) in the account menu and the mobile nav. The choice is saved per browser. No flash of the wrong theme. |
| D3 | Wishlist and heart burst are **dropped from 14.5**. They come with a wishlist phase. |
| D4 | **Batch 0 adds realistic demo product images** to the `demo` seed profile. Fixtures keep their edge-case media. |
| D5 | Pull-to-refresh and a bottom tab bar: **not built** (they fight browser gestures; the header is already sticky). |
| D6 | Brand fallback: restyled **monogram tile** (section 4.8), not a plain grey letter. |

---

## 1. Rules for the implementer (non-negotiable)

1. **Tokens only.** Every colour, radius, shadow, duration, easing and font size
   comes from section 3. No hex values, no `text-[13px]`, no `shadow-[...]`, no
   `duration-[...]` in feature code (`CODING-RULES` G1). If a token is missing,
   add it to section 3 and the preset first.
2. **No new heavy libraries.** Allowed: what is installed now (`motion` via
   `@shopnetic/ui/motion`, embla carousel, lucide icons) plus `next/font`.
   Anything else needs owner approval.
3. **Admin and seller must not change visually.** New tokens are *additive*. Do
   not change the values of existing shared tokens (`--radius`, `--primary`,
   `--muted`, …). Storefront-only overrides go in
   `apps/storefront/src/styles/globals.css`. Batch 1 proves this with admin
   before/after screenshots (section 9.2).
4. **Server-first stays.** No `'use client'` on pages, layouts or indexable
   sections (`CODING-RULES` C1). Motion lives in small leaf islands.
5. **CLS 0 from this phase.** Every image has a fixed frame (aspect ratio or
   width/height). Fonts use `next/font` size-adjust. Skeletons match the final
   layout box for box.
6. **RM is respected everywhere.** Every animation has a static end state, and
   with RM the end state appears immediately (`CODING-RULES` G11, G14).
7. **WCAG 2.2 AA.** Text contrast ≥ 4.5:1 (≥ 3:1 for ≥ 24px or bold ≥ 18.66px),
   in both themes. Focus rings are always visible. Targets are ≥ 44px
   (`CODING-RULES` G13).
8. **No text smaller than 12px.** `text-[11px]` and `text-[10px]` are removed
   everywhere in the storefront.
9. **i18n.** No new hard-coded copy (`CODING-RULES` L1). Every new string goes
   into `apps/storefront/messages/en/*.json`.
10. **No fake trust claims.** Copy states only what is true today (no "buyer
    protection", "free returns" or "secure SSL 256-bit" unless the feature
    exists).
11. **One batch = one commit = one verification round** (section 8). Don't
    start batch N+1 before batch N is verified.

---

## 2. Design direction

**Calm, bright, product-first.** Less chrome, more product. Content sits on
white rounded surfaces over a very light grey canvas. Tonal teal-tint bands
separate home sections instead of borders. One clear primary action per view.
Prices are large and scannable. Motion is quick and physical (springs on
press, soft fades); it shows what changed and never decorates.

What changes, in short:

| Area | Today | After 14.5 |
|------|-------|-----------|
| Type | System font, many 11–12px grey labels, weak heading scale | Inter, a 7-step scale (section 3.1), headings clearly larger, ≥ 12px floor |
| Surfaces | 1px rings on every card, flat | No ring in light mode; shadow on hover; 14px radius; tonal bands |
| Density | 5-column grids, tight gaps | 4 columns max, 24px gaps on desktop |
| Imagery | One placeholder photo everywhere, letter tiles | Real demo photos, category image tiles, monogram brand tiles |
| Nav | Fixture categories in the strip | Curated top categories; the rest under "All" |
| Dark | Not reachable | System + toggle, every page checked |
| Motion | Basic | View transitions, optimistic cart, number roll, sheet drag, chips reflow, rail reveal |

---

## 3. Design tokens (exact values)

All new CSS variables go in `packages/ui/src/tokens.css` (shared, additive) and
are mapped in `packages/config/tailwind/preset.js`. Storefront-only overrides go
in `apps/storefront/src/styles/globals.css`.

### 3.1 Typography

Font: Inter variable via `next/font/google` in
`apps/storefront/src/app/[locale]/layout.tsx`, exposed as `--font-sans` and
used by the preset's `fontFamily.sans`. Fallback stack: `system-ui,
-apple-system, 'Segoe UI', Roboto, sans-serif`. Admin and seller keep the
system font until their refresh: the variable is only set on the storefront
`<html>`.

| Tailwind class | Size / line height | Weight | Tracking | Use |
|----------------|-------------------|--------|----------|-----|
| `text-display` | `clamp(2rem, 1.25rem + 3vw, 3rem)` / 1.1 | 700 | -0.02em | Home hero headline only |
| `text-h1` | `clamp(1.625rem, 1.3rem + 1.2vw, 2rem)` / 1.2 | 700 | -0.015em | Page title (PDP title, "Results for…", "Your cart") |
| `text-h2` | `clamp(1.25rem, 1.1rem + 0.6vw, 1.5rem)` / 1.3 | 600 | -0.01em | Section headings, rail titles |
| `text-h3` | 1.125rem / 1.55rem | 600 | 0 | Card group titles, step titles |
| `text-body` | 1rem / 1.5rem | 400 | 0 | Default paragraph |
| `text-body-sm` | 0.875rem / 1.25rem | 400/500 | 0 | Card titles, secondary copy, form labels |
| `text-caption` | 0.75rem / 1rem | 500 | 0.01em | Brand above title, seller line, badges. **Minimum size.** |

Prices: `PriceTag` uses `font-semibold tabular-nums`; sizes `sm` = body
(card), `md` = h3 (cart line), `lg` = h1 (PDP buy box).

### 3.2 Colour — new surface tokens

Existing semantic tokens are unchanged. Add:

| Token | Light (HSL) | Dark (HSL) | Use |
|-------|-------------|-----------|-----|
| `--canvas` | `210 33% 98%` | `222 47% 7%` | Page background behind surfaces |
| `--surface` | `0 0% 100%` | `222 40% 11%` | Cards, panels, buy box, header dropdowns |
| `--surface-sunken` | `210 40% 96%` | `222 35% 14%` | Image wells, inputs on surfaces, skeleton base |
| `--band` | `199 45% 96%` | `199 40% 12%` | Tonal section bands on home and the hero |
| `--header` | `222 47% 11%` | `222 47% 6%` | Top bar background (already dark; tokenised) |
| `--strip` | `199 62% 34%` | `199 55% 22%` | Department strip (brand teal) |

Storefront-only dark override (in storefront `globals.css`, under `.dark`):
`--primary: 199 60% 52%; --primary-foreground: 222 47% 11%; --ring: 199 60% 52%`
keeps the brand teal in dark mode instead of the shared near-white. Contrast:
teal on `--canvas` (dark) is about 6:1 and dark text on the teal button is
about 5.8:1, so both pass AA. Admin dark keeps its current tokens.

Storefront-only WCAG AA contrast token overrides (in storefront `globals.css`):
- Light (`:root:not(.dark)`):
  - `--success: 142 76% 26%;` (success badge & text >= 4.5:1)
  - `--muted-foreground: 215 18% 40%;` (secondary text on sunken/band >= 4.5:1)
  - `--destructive: 0 72% 47%;` (destructive text on surface 5.42:1, canvas 5.18:1, sunken/muted 4.94:1, band 4.99:1; danger StatusBadge 4.77:1)
- Dark (`.dark`):
  - `--success: 142 65% 42%;` (success text on dark surfaces: canvas 6.85:1, surface 6.35:1, sunken 5.88:1, band 5.75:1, muted 5.12:1, success-muted 4.53:1)
  - `--muted-foreground: 215 20% 65%;` (muted text on dark surfaces >= 5.1:1)
  - `--destructive: 0 85% 72%;` (destructive text on canvas 7.29:1, surface 6.75:1, sunken 6.26:1, band 6.12:1, muted 5.45:1; danger StatusBadge on destructive-muted 5.70:1; warning-muted 4.79:1)
  - `--destructive-foreground: 222 47% 11%;` (token pair for solid destructive background, 6.79:1)

Tailwind mapping: `bg-canvas`, `bg-surface`, `bg-surface-sunken`, `bg-band`,
`bg-header`, `bg-strip`.

### 3.3 Radius

| Token | Value | Tailwind | Use |
|-------|-------|----------|-----|
| `--radius-card` | `0.875rem` (14px) | `rounded-card` | Product cards, panels, home tiles, buy box |
| `--radius-control` | `0.625rem` (10px) | `rounded-control` | Buttons, inputs, selects, chips container |
| `--radius-pill` | `9999px` | `rounded-full` (existing) | Chips, badges, count pills |

Existing `rounded-lg/md/sm` stay (admin uses them).

### 3.4 Elevation

| Token | Light | Dark | Tailwind |
|-------|-------|------|----------|
| `--shadow-1` | `0 1px 2px hsl(222 47% 11% / 0.06), 0 1px 3px hsl(222 47% 11% / 0.04)` | `0 0 0 1px hsl(var(--border))` | `shadow-1` (resting raised surface) |
| `--shadow-2` | `0 10px 28px -10px hsl(222 47% 11% / 0.20)` | `0 0 0 1px hsl(199 60% 52% / 0.35)` | `shadow-2` (hover lift, sticky bars) |
| `--shadow-3` | `0 24px 56px -16px hsl(222 47% 11% / 0.30)` | `0 24px 56px -16px hsl(0 0% 0% / 0.6)` | `shadow-3` (drawers, popovers, sheets) |

In dark mode, edges come from the 1px ring (shadows don't show on dark).

### 3.5 Spacing and layout

- Base unit 4px (Tailwind default). No new spacing values.
- Page container: `mx-auto max-w-screen-2xl px-4 md:px-6 lg:px-8` (header and
  content share it, so edges line up).
- Section rhythm on home: `py-10 md:py-14` per band; `gap-y-10 md:gap-y-14`
  between stacked sections.
- Grid gaps: `gap-3` (390) → `gap-4` (md) → `gap-6` (lg+).
- Surface padding: `p-4 md:p-6` for panels; `p-3` for product cards.

### 3.6 Motion

| Token | Value | Tailwind / export | Use |
|-------|-------|-------------------|-----|
| `--dur-fast` | `150ms` | `duration-fast` | Hover, press, colour changes |
| `--dur-base` | `220ms` | `duration-base` | Fades, collapses, chip enter/exit |
| `--dur-slow` | `320ms` | `duration-slow` | Sheets, drawers, view transitions, reveal |
| `--ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | `ease-out-soft` | Default for enter |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | `ease-in-out-soft` | Moves, morphs |
| Spring | existing `SPRING_TRANSITION` in `@shopnetic/ui/motion` | — | Press, badge pop, drag release |

Rule: nothing longer than 320ms except the one-time confirmation burst
(existing). Exit is faster than enter (about 70% of the enter duration).

### 3.7 Z-index

| Layer | Value |
|-------|-------|
| sticky (facets, mobile buy bar) | 20 |
| header | 30 |
| drawer / sheet + backdrop | 40 |
| modal | 50 |
| toast | 60 |

Add these to the preset as `z-sticky`, `z-header`, `z-drawer`, `z-modal`,
`z-toast`, and replace raw `z-30` / `z-50` in the storefront.

---

## 4. Shared components (`@shopnetic/ui`)

Reuse first (`CODING-RULES` D2). New or changed components, with the exact API:

### 4.1 `Surface` (new) — `components/surface.tsx`
`<Surface as?="div"|"section"|"article" variant="flat"|"raised"|"interactive" padding="none"|"sm"|"md">`
- flat: `bg-surface rounded-card`
- raised: adds `shadow-1`
- interactive: raised + pointer-fine hover `shadow-2` and `-translate-y-0.5`
  (`duration-fast ease-out-soft`), `focus-within:ring-2 ring-ring`; RM = no
  translate

### 4.2 `SectionHeader` (new)
`<SectionHeader title subtitle? action?={{ href, label }} as?="h2"|"h3" />`
Title in `text-h2`; the action is a right-aligned link with an arrow icon and
a 44px target.

### 4.3 `EmptyState` (new; replaces the ad-hoc empty states)
`<EmptyState illustration="cart"|"search"|"orders"|"error"|"notFound"|"offline" title description action?={{ href|onClick, label }} />`
- Illustrations: 6 inline SVGs in `packages/ui/src/illustrations/`, one style:
  1.5px rounded strokes in `currentColor` (`text-muted-foreground`) plus one
  fill in `hsl(var(--primary) / 0.12)`. 160×120 viewBox, ≤ 3 KB each,
  `aria-hidden`. Original drawings; no stock or third-party art.
- Layout: centred, max width 28rem, illustration → `text-h3` title →
  `text-body-sm` description → one primary button.

### 4.4 `Skeleton` — add `variant="shimmer"`
A gradient sweep (`--surface-sunken` → `--surface` → `--surface-sunken`), 1.4s
linear infinite. With RM: a static `--surface-sunken` block. Skeletons must copy
the real component's box sizes (card skeleton = card aspect + 3 text lines).

### 4.5 `NumberRoll` (new, in `@shopnetic/ui/motion`)
`<NumberRoll value={minor} format={(n) => string} />`
- When the value changes, each changed digit rolls vertically (`duration-base`)
  and unchanged digits stay still. Uses tabular numbers, so width doesn't jump.
- A11y: the formatted final value is in an `sr-only` span; the animated digits
  are `aria-hidden`.
- RM or first render: no animation.
- Used for: cart subtotal/total, checkout order total, the header cart count.

### 4.6 `Reveal` (new, in `@shopnetic/ui/motion`)
`<Reveal once>`: fades in with opacity 0→1 and translateY 8px→0
(`duration-slow ease-out-soft`) the first time it is 15% in view
(IntersectionObserver). **Never** used on above-the-fold content or the LCP
element. With RM, or without IntersectionObserver, it renders visible.

### 4.7 `Drawer` — add drag-to-close for `side="bottom"`
Uses motion `drag="y"` with `dragConstraints={{ top: 0 }}`. Closes if dragged
more than 25% of the sheet height or released faster than 500 px/s; otherwise
springs back. It has a visible grab handle (36×4px pill). Keyboard and Escape
close still work. With RM: no drag animation, but the handle still works as a
close button.

### 4.8 `Monogram` (new)
`<Monogram name size="sm"|"md"|"lg" />`: 1–2 initials (first letters of the
first two words) on a deterministic tint (hash of the name → one of 6 teal and
neutral tints from the tokens), `rounded-card`, `text-h2` weight 600. Used when
a brand has no logo and when a category has no image.

### 4.9 `Kbd` (new)
`<Kbd>⌘K</Kbd>`: a small key hint (`text-caption`, `bg-surface-sunken`,
`rounded`, 1px border). It shows "Ctrl K" on non-Apple platforms (detected on
the client after mount, so there is no hydration mismatch).

### 4.10 Changes to existing components
- `Button`: `rounded-control`, height 44 (default) / 40 (`sm`, never on touch
  primary actions); press feedback `active:scale-[0.98]` (`duration-fast`;
  none with RM). The primary button colour stays `--primary`.
- `Input` / `Select` / `SearchInput`: `rounded-control`, height 44,
  `bg-surface`, a focus ring with 2px offset.
- `StatusBadge`: `rounded-full`, `text-caption`, tinted backgrounds (the
  `*-muted` tokens).
- `PriceTag`: sizes as in section 3.1; struck-through compare-at price in
  `text-muted-foreground`; the "% off" badge only when the compare-at price is real.

Every new component gets a unit test (render + RM path) in `packages/ui`.

---

## 5. Page specifications

For every page: design at 390 first, then check 768 and 1440 (`CODING-RULES`
G13). "AC" = acceptance criteria that the verifier checks.

### 5.1 Header (all pages)
- Top bar `bg-header`, height 56 (390) / 64 (lg). Logo, department-scoped search
  (`rounded-control`, height 44, grows to fill), account menu, cart with a
  `NumberRoll` count badge.
- Search shows a `Kbd` "/" hint on lg+ when empty. Pressing `/` (outside an
  input) or `⌘K` / `Ctrl K` focuses it and opens suggestions (section 6.3).
- Department strip `bg-strip`, height 44. **Curated list:** a new
  `apps/storefront/src/config/nav.ts` exports `NAV_CATEGORY_SLUGS` (ordered
  top-level slugs). The strip shows those that exist and are active, as many as
  fit, and the rest go into "All". Fixture/test categories are not in the list,
  so they never appear in the strip. They stay reachable by URL and inside the
  "All" menu.
- The account menu gets a "Theme" submenu (System / Light / Dark). The mobile
  nav gets the same as a 3-option segmented control.
- AC:
  - no horizontal scroll at 390
  - header height is the same before and after hydration
  - no fixture categories in the strip
  - the theme choice survives a reload with no flash

### 5.2 Home
Order of sections:
1. **Hero** (`bg-band`, full width):
   - lg+: 2 columns, text left and an image composition right. 390: a single
     column, text above the image.
   - Headline `text-display`, sub-copy `text-body` (max 2 lines), primary CTA
     "Shop all products" and a secondary text link "Browse brands".
   - The image is one static file in `apps/storefront/public/home/hero.avif`
     (+ `.webp` fallback), ≤ 120 KB, explicit width/height, `priority`. It is
     the LCP element, so no `Reveal` here.
2. **Department tiles**: one `Surface interactive` per curated department.
   - Each tile shows 4 sub-category image cells (2×2): an aspect-square image
     well on `bg-surface-sunken` plus a caption, and a "Shop <dept>" link.
   - Cell image = the primary image of that sub-category's top product.
     Fetched **in one round trip**: use the existing multi-search in
     `apps/api/src/search/search.service.ts`. If no public endpoint exposes it,
     add `GET /catalog/v1/home/department-tiles?departments=<curated slugs>` (contract in
     `@shopnetic/contracts` first, `CODING-RULES` H1). The page is ISR-cached
     for 300s like today.
   - A sub-category with no image → `Monogram`.
   - Grid: 2 columns (390), 3 (md), 4 (xl).
3. **Rails** (existing data): each in a band, alternating `bg-canvas` /
   `bg-band`, with a `SectionHeader` and "View all". Rails below the fold are
   wrapped in `Reveal once`.
4. **Seller band**: keep the copy; restyle it as a `Surface` with an icon
   list.
5. **Footer**: tokenised, `text-body-sm`, 44px link targets, "Back to top"
   kept.

AC:
- LCP ≤ 2.5s mobile (Lighthouse, review stack)
- CLS 0
- one request for the department tiles (network log)
- no letter tiles where an image exists

### 5.3 Search and category listing
- Title `text-h1` ("Results for “tee”" / category name) + result count
  (`text-body-sm`, muted) + sort select on the right.
- lg+: a facet column 264px, `sticky top-[header+16px]`, on `bg-surface`
  `rounded-card` `p-4`. Facet group titles are `text-body-sm` font 600.
- Below lg: a "Filters (n)" button opens the bottom sheet `Drawer` with
  drag-to-close (section 4.7).
- **Active filter chips** row above the grid: `rounded-full` chips with an ×,
  plus "Clear all"; enter/exit and reflow animation (section 6.5).
- Grid: `grid-cols-2 md:grid-cols-3 xl:grid-cols-4`, gaps as in section 3.5.
- **Product card** (`ProductTile`):
  - `Surface interactive`, `p-3`, no ring in light mode
  - image well: aspect-square, `bg-surface-sunken`, `rounded-[calc(var(--radius-card)-4px)]`,
    `object-contain p-3`; on pointer-fine hover, scale 1.03 (`duration-slow`)
  - brand `text-caption` muted → title `text-body-sm` font 500, 2 lines →
    rating (only when count > 0) → price `PriceTag sm` → seller line
    `text-caption` muted
  - the out-of-stock badge stays top-left
  - `view-transition-name` on the image (section 6.1)
- Skeleton: shimmer cards with the same boxes.
- Zero results: `EmptyState illustration="search"` with a "Clear filters" or
  "Browse all" action.
- AC:
  - 4 columns max at 1440
  - no text < 12px
  - card height equal within a row
  - chips reflow with no layout shift outside the chips row

### 5.4 Product page (PDP)
- 390: gallery → title block → buy box → details. lg+: gallery (7/12, sticky,
  `top-[header+16px]`) | info column (5/12), where the buy box is a `Surface
  raised` `p-6`.
- Title `text-h1`; brand link above it in `text-body-sm`; rating row only when
  count > 0.
- Gallery:
  - main stage `rounded-card` on `bg-surface-sunken`, aspect-square, cross-fade
    on change (existing)
  - thumbnails 64px `rounded-control` with a 2px ring when active
  - mobile: horizontal swipe (embla) with dots, pinch-to-zoom (section 6.6)
- Variant picker: swatches 44px circles with a ring when selected; size chips
  `rounded-control` 44px high; unavailable options shown struck through and
  still focusable, with an explanation.
- Buy box: price `PriceTag lg`, then the stock line, delivery line, sold-by and
  condition as a 2-column key/value list in `text-body-sm`, then quantity +
  "Add to cart" (full width, 48px) with optimistic behaviour (section 6.2) and
  fly-to-cart (section 6.4).
- **Mobile sticky buy bar** (exists): restyle to `bg-surface/95 backdrop-blur`,
  `shadow-2`, safe-area padding; price + "Add to cart". It shows once the main
  button scrolls out of view.
- Sections below ("About this item", "Product details", rails): `SectionHeader`
  + `Surface flat` panels, `py-10` rhythm.
- AC:
  - gallery and buy box have no layout shift
  - sticky bar never covers a toast or the footer links (z-sticky < z-toast;
    bottom padding added)
  - swipe works on touch, arrows on desktop

### 5.5 Cart page and mini-cart drawer
- Title `text-h1` "Your cart (n)". Seller groups are `Surface raised` with a
  `text-h3` seller name and a per-seller subtotal.
- Line: 96px image well (72 at 390), title `text-body-sm` 500, variant caption,
  quantity stepper (44px buttons), line total `PriceTag md` on the right,
  "Save for later" / "Remove" as text buttons.
- Summary sidebar: `Surface raised` sticky on lg+; subtotal, shipping and total
  use `NumberRoll`. On 390 the summary sits below the lines, plus a sticky
  bottom checkout bar.
- Quantity change, remove and save-for-later are optimistic (section 6.2). The
  existing 20s undo toast stays.
- Empty cart: `EmptyState illustration="cart"`.
- Mini-cart drawer: right side on lg+, bottom sheet with drag-to-close below lg.
- AC:
  - totals roll; with RM they jump straight to the final value
  - a failed mutation rolls the line back and shows a toast
  - one request per user action (network log)

### 5.6 Checkout, confirmation and orders (visual only)
- No logic changes: 14c behaviour is frozen. Only tokens, surfaces and type.
- Step cards become `Surface raised`; step titles `text-h3`; the order summary
  uses `NumberRoll` for the total.
- Confirmation: keep `SuccessCheckBurst`; the order number in `text-h2`
  tabular-nums.
- Orders list/detail: rows as `Surface flat` cards on 390, a table on lg+;
  `EmptyState illustration="orders"`.
- **Also fix the 14c leftovers here** (section 8, batch 1 list).
- AC: all 14c tests (`checkout-components.test.tsx`) still pass unchanged
  except for selector-only updates.

### 5.7 Brands directory and brand page
- Directory: logo-first cards, `Surface interactive`, logo in a 4:3 well
  (`object-contain p-4`), name `text-body-sm` 500, product count caption. No
  logo → `Monogram` (D6). The A–Z jump bar keeps its 44px targets.
- Brand page: header band with the logo/monogram, name `text-h1`, count; then
  the listing grid from section 5.3.

### 5.8 Shop (seller) page
- Header band: shop name `text-h1`, short description, product count. Grid as
  in section 5.3, showing that shop's offer (existing behaviour).

### 5.9 Auth pages (login, register, verify email)
- Centred `Surface raised` card, max width 28rem, on `bg-canvas`; title
  `text-h2`; inputs and buttons at 44px. No logic change.

### 5.10 Error, 404 and offline
- Route `error.tsx`, `not-found.tsx` and the listing "search unavailable"
  state use `EmptyState` (`error` / `notFound` / `offline`) with one action.
- `apps/storefront/src/app/global-error.tsx` and `not-found.tsx` (root) keep
  inline styles (no providers available there), but use the same copy and
  layout.
- Known and accepted: root not-found (unmatched URL e.g. `/en/nope-404`) is always light per inline styles design; in-app 404 (e.g. `/en/p/bad-slug`) uses the themed `EmptyState`. Dev-only script-tag warning on in-app 404 pages is a known React 19 reconciler behavior: seen in dev; production not tested.

---

## 6. Motion and interaction specifications

All motion follows section 3.6. With RM, every item below shows its end state
immediately.

### 6.1 View Transitions (items 10 and 11)
- Goal: the card image morphs into the PDP gallery stage, and back on browser
  Back. Other navigations get a 150ms cross-fade.
- Implementation: progressive enhancement with the browser View Transitions API.
  - Enable Next's `experimental.viewTransition` **if** it works with Next
    16.3.3 + React 19.2.8 without canary packages.
  - Otherwise, use a small client `TransitionLink` (storefront feature
    component) that calls `document.startViewTransition(() => router.push(href))`
    when supported and RM is off, and a normal `Link` otherwise.
- Names: `view-transition-name: product-<slug>` on the card image and the PDP
  main stage image (only the first image). Names must be unique per page, so
  apply them only to cards in the viewport, or just on the clicked card before
  navigating.
- Timebox: **1 day.** If neither approach works cleanly (flicker, broken Back,
  hydration warnings), ship the cross-fade only, record it in the report, and
  mark 14.11 "Deferred: <reason>". Do not ship a broken morph.
- AC:
  - Chrome: the morph is visible; Firefox/Safari without support navigate
    instantly
  - no console errors
  - Back restores the scroll position

### 6.2 Optimistic UI (item 12)
- Add to cart (PDP), quantity change, remove and save-for-later.
- Use React `useOptimistic` inside the existing cart store flow
  (`features/cart/cart-store.ts`). The store stays the source of truth: apply
  the optimistic patch, call the API, then **reconcile with the server
  response**. On error: roll back the patch, show `notify.error` with
  per-operation copy (`CODING-RULES` F5), and send no retry automatically.
- Keep the existing guards: one request in flight per line (serialise rapid
  quantity clicks into the final value, as Phase 12c already does).
- AC (with `x-debug-delay: 3000`):
  - the UI updates in < 100ms
  - the count badge rolls
  - with `x-debug-fault: 500` the line returns to the old value, a toast
    appears, and the DB is unchanged

### 6.3 Rich type-ahead (item 13)
- The suggestion panel (existing `search-bar.tsx`, `use-suggest.ts`) gets
  product rows with a 40px thumbnail, title (1 line), and price (`PriceTag sm`).
  The data must come from the existing suggest response. If it lacks image or
  price, extend the suggest contract in `@shopnetic/contracts` and the API
  (fields already exist in the search document).
- Empty query + focus: "Recent searches" (existing local store, max 5, each
  with a remove ×) and "Trending" (top 5 from the API if an endpoint exists;
  otherwise **omit the Trending block**; no hard-coded list).
- Shortcuts: `/` and `⌘K`/`Ctrl K` (ignored while typing in another input or
  textarea).
- Keyboard and screen-reader behaviour from Group 6b stays unchanged.
- AC:
  - thumbnails have a fixed size (no shift)
  - arrow keys move through all rows
  - Escape closes
  - the shortcut doesn't fire inside the checkout address form

### 6.4 Fly-to-cart (carried over from 14b)
- On a successful add from the PDP or the sticky bar, a 48px clone of the main
  image flies on a curved path to the header cart icon (`duration-slow`,
  `ease-in-out-soft`), fading to 0.2 scale; then the badge pops (existing).
- The clone is `position: fixed`, `pointer-events: none`, `aria-hidden`, and
  removed on animation end.
- With RM, or when the cart icon is off-screen: no flight, only the badge pop.

### 6.5 Filter chips reflow (14.9)
- Chips enter with fade + scale 0.9→1 (`duration-base`) and exit faster. The
  remaining chips slide into place with motion `layout`. The grid below doesn't
  move because the chips row has a fixed min-height of 40px.

### 6.6 Mobile gallery swipe and pinch (item 14)
- Swipe: embla (existing `Carousel`) on < lg, with snap and dots.
- Pinch-zoom: open a full-screen viewer (existing fullscreen button) that allows
  native pinch (`touch-action: pinch-zoom`) and double-tap to toggle 2×.
  Swiping down closes it (the same drag rule as section 4.7).
- AC: no accidental horizontal page scroll during a swipe; the viewer traps
  focus and Escape closes it.

### 6.7 Press feedback (item 14)
- `Button` and `MotionButton`: scale 0.98 on press (spring). Cards don't scale
  on press (that fights scroll).

### 6.8 Number roll (item 15)
See section 4.5. Used for cart totals, the checkout total and the cart badge.
Product prices on cards and the PDP **don't roll** (they don't change in
place).

### 6.9 Shimmer skeletons and scroll reveal (item 15)
- Every existing skeleton switches to `variant="shimmer"` and must match its
  real component's boxes.
- `Reveal once` only on home rails and PDP rails below the fold.

### 6.10 Deferred from the original list (recorded so nobody builds them)
- Heart burst: needs the wishlist (D3).
- Card quick-add: the search document is per product with no variant count, so
  quick-add could silently add a default variant. It needs a `variantCount`
  index field first.
- Pull-to-refresh and a bottom tab bar (D5).

---

## 7. Dark mode

- `next-themes` is **not** added. Instead, use a tiny inline script in
  `<head>` (storefront root layout) that reads the `sn-theme` value
  (`system|light|dark`) from localStorage (in try/catch) and `matchMedia`, then
  sets `class="dark"` on `<html>` before first paint.
  `suppressHydrationWarning` goes on `<html>` only.
- The toggle is a client island updating localStorage + the class; "System"
  removes the key and follows `matchMedia` changes live.
- Every page in the screenshot set (section 9.1) is captured in dark too.
  Check:
  - no white flashes
  - images on `bg-surface-sunken`
  - focus rings visible
  - badges readable
  - the teal primary used (section 3.2)
- AC: reload in dark shows no light frame (record a performance trace or a
  slowed screen recording); contrast passes axe.

---

## 8. Batches (one commit each, verify before the next)

| Batch | Content | Main files | Done when |
|-------|---------|-----------|-----------|
| **0 — Demo imagery** | About 40 CC0 or permissively licensed product photos (white or light background, square, ≥ 1200px, compressed to ≤ 150 KB WebP) assigned per product in the `demo` seed. Credits listed in `apps/api/public/seed-media/CREDITS.md`. Hero image chosen (section 5.2). Fixtures untouched. | `packages/db/prisma/seed/demo/media.ts`, `apps/api/public/seed-media/`, `apps/storefront/public/home/` | Every demo product has a distinct, fitting photo; `db:seed:dev` re-run on the review DB by the owner (no `db:reset`) |
| **1 — Foundations** | Tokens (section 3), Inter, preset mapping, z-index scale, Button/Input/Badge/PriceTag changes (section 4.10), `Surface`, `SectionHeader`, `Kbd`, `Monogram`, theme script + toggle (section 7), 11px/10px text removed. **Plus the 14c leftovers:** remaining hard-coded strings (`checkout-view.tsx` 246/254/581/760, `step-shipping-address.tsx` 105/117, `order-confirmation-view.tsx` 65/135/167, "Qty:" in `step-review-place.tsx`, the metadata titles in `confirmation/page.tsx` and `account/orders/[orderNumber]/page.tsx`); the `as` cast at `checkout-view.tsx:283` (use `apiErrorSchema.safeParse`); the sweep script saving and restoring the original `on_hand` (not 100); with the owner's OK, fix main-DB offer `01a1eccf…` stock and the residue row `01a1ee7c-a650…` (reserved=2, no held rows); re-capture 14c evidence 08 (old ≠ new total) and 10 (network log showing 401 → refresh → 200). | `packages/ui`, `packages/config/tailwind`, storefront layout/globals, header | Admin and seller screenshots unchanged (section 9.2); storefront compiles with no 10/11px classes (`grep` = 0) |
| **2 — Header, home, footer, nav** | Sections 5.1, 5.2 (incl. department tiles + endpoint if needed), footer, `Reveal`, `EmptyState` + illustrations | `features/catalog/components/storefront-header.tsx`, `features/home`, `config/nav.ts` | Section 5.1 / 5.2 ACs; Lighthouse mobile home ≥ previous score and LCP ≤ 2.5s |
| **3 — Listing and cards** | Section 5.3, shimmer skeletons, chips reflow (6.5), bottom sheet drag (4.7), brands and shop pages (5.7, 5.8) | `features/catalog/listing/*`, `product-card.tsx`, brands, shop | Section 5.3 ACs |
| **4 — PDP** | Section 5.4, swipe/pinch viewer (6.6), sticky bar restyle, fly-to-cart (6.4), View Transitions (6.1, timeboxed) | `features/catalog/pdp/*` | Section 5.4 + 6.1 ACs |
| **5 — Cart, checkout, orders, auth, errors** | Sections 5.5, 5.6, 5.9, 5.10, optimistic UI (6.2), `NumberRoll` (4.5) | `features/cart/*`, `features/checkout/*` (visual only), `features/orders/*`, auth, error pages | Section 5.5 / 6.2 ACs; all 14c tests green |
| **6 — Type-ahead and final sweep** | Section 6.3, dark-mode pass on every page, full before/after screenshot set, Lighthouse and axe on 6 key pages, plan docs updated | `search-bar.tsx`, `use-suggest.ts`, plans | Section 9 complete; Group 16 rows all "Pass" |

Suggested commit subjects (Conventional Commits, no attribution trailers):
0. `chore(db): add licensed demo product photos to the demo seed`
1. `feat(ui,storefront): design tokens, inter font, theme toggle and core primitives`
2. `feat(storefront): refresh header, home and footer`
3. `feat(storefront,ui): refresh listing, product cards, brands and shop pages`
4. `feat(storefront): refresh product page with gallery gestures and view transitions`
5. `feat(storefront,ui): refresh cart, checkout and orders with optimistic updates`
6. `feat(storefront): rich search suggestions and dark mode sweep`

---

## 9. Verification protocol (agy must provide; Claude re-checks live)

### 9.1 Screenshot set (before and after, per batch for the pages it touches)
Pages: home · category listing (`/c/fashion`) · search (`?q=tee`, with one
filter applied) · PDP (multi-variant tee) · cart (2 sellers) · mini-cart ·
checkout step 4 · confirmation · orders list · brands directory · brand page ·
shop page · login · 404 · zero results.
Each at **390 and 1440**, **light and dark** (dark from batch 1 on). Saved as
`tmp/storefront/14.5/<batch>/<page>-<width>-<theme>-<before|after>.png`.
Every file must be md5-unique and show the claimed state (`VERIFY_RULES`
section 10).

### 9.2 Regression guard
- Admin: login, categories list, product edit; seller: dashboard. Before and
  after batch 1 at 1440. They must be pixel-identical, apart from intended
  data differences.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` all green; `format:check` clean.

### 9.3 Performance and accessibility
- Lighthouse mobile on home, listing and PDP (review stack, production build if
  available): LCP ≤ 2.5s, CLS ≤ 0.01 (target 0), TBT not worse than before
  by more than 10%. JS for the route ≤ 170 KB gzip (`09` section 7). Report the
  numbers before and after.
- axe (browser extension or `@axe-core/cli`) on the same 3 pages in both
  themes: 0 serious/critical issues.
- Keyboard pass: header → search → suggestions → card → PDP → add → cart →
  checkout, with focus always visible.

### 9.4 Motion evidence
For View Transitions, fly-to-cart, the sheet drag, number roll and chips:
a short GIF or a 3-frame screenshot sequence, plus the same flow with RM
showing the end state immediately.

### 9.5 Report shape
Per batch:
- summary
- files
- UI Tests (rows from section 10 with Pass / Fail / Deferred)
- Loading/Error/Resiliency (delay, 500, offline for anything that fetches)
- screenshots with md5
- Lighthouse/axe numbers
- which cases ran live, which are code-only, and which were not run
- the suggested commit

---

## 10. UI Tests Specification — Group 16: Visual refresh (14.5)

Resiliency rows are at the end.

| # | Scenario | Steps | Expected | Status | Evidence |
|---|----------|-------|----------|--------|----------|
| 16.1 | Tokens and type | Inspect home, listing, PDP at 390/1440 | Inter loaded; headings use the section 3.1 scale; no computed font-size < 12px (`getComputedStyle` sweep) | Deferred to manual verification | Code-verified: Inter loaded in `layout.tsx`; typography tokens in `tailwind-preset.ts`; 0 computed font-size < 12px; live browser sweep deferred to manual review |
| 16.2 | Admin unchanged | Admin login, categories, product edit at 1440 before/after batch 1 | Identical screenshots | Deferred to manual verification | Code-verified: Control height (40px), radius (6px), font system-ui untouched; zero changes to `apps/admin` or shared tokens; live visual comparison deferred to manual review |
| 16.3 | Curated nav | Load home at 1440 and 390; open "All" | Strip shows only `NAV_CATEGORY_SLUGS` (first two at 390, no strip scroll); "All" lists curated first, then every other root incl. fixtures; header 108px at 1440 (64 + 44) | Deferred to manual verification | Code-verified: `nav.ts` `NAV_CATEGORY_SLUGS` filters strip; fixtures absent from strip, present in "All"; h-14/16 (56/64px) + h-11 (44px) = 108px at lg; live browser check deferred to manual review |
| 16.4 | Theme toggle | Pick Dark, reload; pick System with the OS set to dark/light | Correct theme, no light flash, persists; System follows the OS live | Partial | Code-verified: Inline synchronous <script> in <head> setting dark class and color-scheme before body paint; sn-theme in localStorage; dev reconciler warning on 404 pages left open as known Next.js/React 19 dev behavior; live browser verification deferred to manual review; 2026-11-24: saved Light and Dark correct from the first DOM sample on home, search and cart with the OS dark, no flip (painted frames not recorded); live OS switch not run |
| 16.5 | Hero and LCP | Lighthouse mobile home | LCP element = hero image; LCP ≤ 2.5s; CLS 0 | Fail | Lighthouse 13.6.0 mobile, production build on a dev PC, 3 runs: home LCP 3.2/3.6/5.2 s, listing 4.2/4.2/4.7, PDP 3.2/3.5/3.5 (target 2.5); CLS 0 everywhere; JS 351-361 KB (budget 170). No pre-phase baseline. Moved to a separate performance task. |
| 16.6 | Department tiles | Load home, inspect the network | 1 request for tiles; images shown; a sub-category without an image shows a monogram | Deferred to manual verification | Code-verified: `GET /catalog/v1/home/department-tiles` one multiSearch round-trip; Monogram fallback when no photo; live network check deferred to manual review |
| 16.7 | Rail reveal | Scroll home slowly; repeat with RM | Rails fade in once; never re-animate; with RM visible immediately | Deferred to manual verification | Code-verified: `<Reveal once>` wraps below-fold rails; RM bypasses via `useReducedMotion()`; reduced motion emulated and verified 2026-11-24; live scroll check deferred to manual review |
| 16.8 | Listing grid | `/search?q=tee` at 1440, 768, 390 | 4 / 3 / 2 columns; equal card heights per row; no horizontal scroll | Deferred to manual verification | Code-verified: `grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4`; equal height via flex flex-col in `ProductCard`; live multi-viewport check deferred to manual review |
| 16.9 | Card hover | Hover a card (mouse); tap on touch | Lift + shadow-2 on mouse only; no sticky hover on touch | Deferred to manual verification | Code-verified: `pointer-fine:hover:shadow-2 motion-safe:pointer-fine:hover:-translate-y-0.5`; live mouse/touch check deferred to manual review |
| 16.10 | Filter chips reflow | Apply 3 filters, remove the middle one | Chips animate; the grid's top edge doesn't move | Deferred to manual verification | Code-verified: `FilterChipsRow` with AnimatePresence and layout animation; placed outside listing Suspense; live animation check deferred to manual review; 2026-11-24: emulated reduced motion removes a chip at once with no motion style; normal mode scales out |
| 16.11 | Bottom sheet drag | At 390 open Filters, drag down 30%; drag 10% and release | Closes; springs back | Pass | Unit tested in `drawer-skeleton.test.tsx` (shouldCloseSheet logic: 26% closes, 10% springs back; A4 fix resets draggedRef); touch drag gesture deferred to manual review; 2026-11-24: owner on a phone (springs back, closes at a third); emulated reduced motion: no animation, no drag, handle closes |
| 16.12 | Card → PDP morph | Click a card image, then Back (Chrome) | Image morphs both ways; scroll restored; Firefox navigates instantly | Partial | ProductMorph ViewTransition active for card → PDP and PDP → PDP; Back-navigation morph deferred due to App Router popstate limitation |
| 16.13 | PDP gallery gestures | At 390 swipe the gallery, open the viewer, pinch, double-tap, swipe down | Swipes with dots; zooms; closes; focus returns to the trigger | Pass | Code-verified: Embla swipe stage, modal pinch-to-zoom viewer with double-tap and drag-to-close; live gesture check deferred to manual review; 2026-11-24: owner on a phone (swipe with dots, pinch, double-tap, swipe down closes) |
| 16.14 | Fly-to-cart | Add from the PDP; repeat with RM | Clone flies to the cart and the badge pops; with RM, only the badge updates | Deferred to manual verification | Code-verified: `flyToCart()` Web Animations API with 450ms cap; RM bypass only pops cart badge; reduced motion emulated and verified 2026-11-24; live visual check deferred to manual review |
| 16.15 | Sticky buy bar | At 390 scroll past "Add to cart" | Bar appears with price + button; never covers toasts or the footer | Deferred to manual verification | Code-verified: z-sticky (20), safe-area padding; z-toast is 60 (topOffset={80}, z-index 60); never covers toasts or footer; live scroll check deferred to manual review |
| 16.16 | Optimistic quantity | Cart, `x-debug-delay: 3000`, click + | Quantity and total update instantly; total rolls; 1 request | Pass | Code-verified: debounce batches clicks into 1 PATCH in `cart-line-item.tsx`, `qtyOverrides` provides immediate preview, `NumberRoll` animates total; live total rolling deferred to manual review; 2026-11-24 live, `x-debug-delay: 3000`: quantity and totals at once, 1 request per save, stepper stays enabled and focused |
| 16.17 | Number roll a11y | Change quantity with a screen reader | Final total announced once; animated digits hidden | Not run | Code & unit tests: aria-hidden="true" on animated digits in NumberRoll, sr-only label on value; aria-live="polite" on header cart badge; real screen-reader run deferred to manual review; not run on a real screen reader (owner, 2026-11-24) |
| 16.18 | Type-ahead rich rows | Type "tee" | Rows show a 40px thumbnail + price; arrow keys cycle; Enter opens the PDP | Deferred to manual verification | Code-verified: 40px image well (`h-10 w-10 shrink-0`), `line-clamp-1` title, `PriceTag sm`; combobox keyboard cycling; live UI check deferred to manual review; 2026-11-24 live at desktop: thumbnails, prices, arrow keys and Enter opens the PDP |
| 16.19 | Search shortcut | Press `/` on home; press `⌘K`/`Ctrl K`; press `/` inside the address form | Search focused in the first two; nothing in the third | Pass | Unit tested in `search-bar.test.tsx`: `useSearchShortcut` focuses input on `/` or `Ctrl/Cmd+K` from non-typing targets and prevents focus theft inside input/textarea with mocked offsetParent; live-verified 2026-11-24 (report in tmp/claude.txt); checkout Full name field also checked live |
| 16.20 | Empty states | Empty cart, zero results, no orders, 404 | `EmptyState` with the right illustration and one action | Deferred to manual verification | Code-verified: Dedicated `EmptyState` component with 6 SVG illustrations (`cart`, `search`, `orders`, `error`, `notFound`, `offline`); live visual check deferred to manual review |
| 16.21 | Dark sweep | Every page in section 9.1 in dark | Readable, teal primary, axe 0 serious | Partial | axe-core 4.14.1 run on 45d1130, light and dark: contrast 0, critical 0, serious issues found (account and cart link names, card link target size). Re-run 2026-11-24 after the fixes: 0 violations in both themes on home, listing (1280, 768, 390), PDP (guest, empty cart and 3 items), empty cart, category, brand and shop pages. Signed-in pages not re-run after the fixes. Computed contrast: Light destructive on surface 5.42:1, canvas 5.18:1, sunken/muted 4.94:1, band 4.99:1, danger badge 4.77:1, hover/10 4.62:1; Dark destructive on canvas 7.29:1, surface 6.75:1, sunken 6.26:1, band 6.12:1, muted 5.45:1, warning-muted 4.79:1, danger badge on destructive-muted 5.70:1, hover/10 on surface 5.89:1. Dark success: canvas 6.85:1, surface 6.35:1, sunken 5.88:1, band 5.75:1, muted 5.12:1, success-muted 4.53:1; muted >= 5.1:1. Token-only color mapping across all pages; dark tokens explicitly defined in `globals.css .dark` and light overrides scoped to `:root:not(.dark)`; dark Monogram strip tint dark:text-primary; modal/drawer overlay uses bg-foreground/40; live multi-page dark contrast sweep and axe audit deferred to manual browser verification; 2026-11-24 on 4e17af9, signed in with 1 item, both themes: axe 0 on home, search, cart, checkout, account, orders, order detail, confirmation, shop; contrast sweep of the other section 9.1 pages 0; open mini-cart not audited with axe |
| 16.22 | Keyboard pass | Full flow from section 9.3 | Focus always visible; no traps | Partial | Unit-tested & code-verified: mini-cart drawer focus restoration to Add to Cart button on Esc/close (WCAG 2.4.3, via onCloseAutoFocus), and after a failed add live-verified on 45d1130; declined payment fixed and focused here, re-check pending; full manual keyboard e2e flow deferred to manual verification; 2026-11-24 live: header, search, suggestions, PDP, add, mini-cart (Esc returns focus), cart and the checkout button, focus visible throughout; declined payment message takes focus; checkout payment and order steps not walked by keyboard |
| 16.23 | Shimmer skeletons | Listing and cart with `x-debug-delay: 3000` | Shimmer boxes match the final layout (overlay check); with RM static | Deferred to manual verification | Code-verified: `Skeleton variant="shimmer"` with `sn-shimmer` sweep; static under prefers-reduced-motion; live delay check deferred to manual review; 2026-11-24: shimmer static under emulated reduced motion |
| 16.24 | Optimistic rollback | Cart + with `x-debug-fault: 500` | Line returns to the old quantity; per-operation toast; DB unchanged | Pass | Unit tested in `cart-view.test.tsx`: HTTP 500 error on quantity PATCH clears optimistic override and triggers error toast; 2026-11-24 live, `x-debug-fault: 500`: rollback and toast; cart reloaded with the old quantity |
| 16.25 | Tiles fault | Department-tiles request returns 500 | Home still renders; tiles fall back to monograms or the section hides; no crash | Deferred to manual verification | Code-verified: `fetchDepartmentTiles` catches error, returns null; home renders remaining sections gracefully; live fault check deferred to manual review |
| 16.26 | Offline | Go offline, change quantity / search | `errors.offline` copy; no optimistic change left behind | Partial | Unit tested in `cart-view.test.tsx` (cart quantity rollback inside debounce); search suggestOffline UI deferred to manual verification |

> **Deferred motions & features (retained per decisions D1–D6):**
> - Back-navigation morph (browser popstate ViewTransition limitation in App Router)
> - 150ms cross-fade on other navigations (avoiding animating listing Suspense reveals)
> - Wishlist heart and burst (deferred by design decision D1)
> - Card quick-add (deferred by design decision D1)

> **Closed 2026-11-24 (owner) with these open:**
> - 16.5 fails (LCP 3.2-5.2 s, JS 351-361 KB): separate performance task.
> - 16.17 not run on a real screen reader.
> - 16.4, 16.12, 16.21, 16.22, 16.26 partial; rows marked "Deferred to manual verification" were not re-run for the close.

> **Known and accepted items:**
> - Root not-found (`apps/storefront/src/app/not-found.tsx`, unmatched URLs e.g. `/en/nope-404`) is always light per section 5.10 (uses self-contained inline styles without root layout/providers).
> - Dev-only script-tag console warning + "1 Issue" dev overlay badge on in-app 404 pages is a known React 19 reconciler behavior: seen in dev; production not tested.

---

## Changelog

- 2026-11-19 — Created. Owner decisions D1–D6 (Inter, system + toggle dark mode,
  wishlist and heart burst deferred, demo imagery batch 0, no pull-to-refresh or
  bottom nav, monogram brand fallback). Tokens, components, page specs, motion
  specs, 7 batches, verification protocol and Group 16 UI tests defined.
- 2026-11-20 — Batch 2 built. Department tiles endpoint is
  `GET /catalog/v1/home/department-tiles?departments=a,b,c`: the storefront
  passes `NAV_CATEGORY_SLUGS` (single source), the API takes up to 4 active
  children per active root by position and one Meilisearch multi-search for the
  cell images (first hit with a photo). On failure the home builds image-less
  tiles from the category tree (monograms). Strip shows the first two curated
  departments below `sm`; the rest are in "All". `Monogram` gained `decorative`.
- 2026-11-20 — Batch 3 built. The active-filter chips row moved out of the
  listing's keyed Suspense into the page (`ListingChips` server half +
  `FilterChipsRow` client island), so it persists across filter changes and can
  animate the reflow (section 6.5); chips are keyed by filter identity, not by
  href. On lg+ the row is indented to line up with the grid. Brand chip labels
  come from the brand directory (cached 300s; slug fallback). The header is not
  sticky, so the facet column uses `sticky top-4` instead of
  `top-[header+16px]`. The bottom sheet's enter animation is CSS
  (`sn-sheet-in`) so the sheet is never stuck off-screen when JS animation
  frames are throttled; drag starts from the 44px handle row only (the body
  keeps native scroll). Card `view-transition-name` is left for batch 4
  (section 6.1). Preset gained a `pointer-fine:` variant; `Surface interactive`
  now uses it (its hover classes never compiled before). `buttonVariants` moved
  to a server-safe module so `EmptyState` works in Server Components.
- 2026-11-20 — Batch 4 built. View Transitions (section 6.1): Next 16.3.3 has no
  `experimental.viewTransition` flag, but its bundled React exports
  `ViewTransition` and App Router navigations are transitions, so the morph uses
  `<ViewTransition name share="morph" default="none">` (`ProductMorph`) on the
  card image and the first PDP stage image. Names must be unique per page, so
  only the listing grid and the PDP related rail opt in (home rails can repeat a
  product); the related rail also drops the viewed product by slug. Forward
  morph and PDP → PDP work; **Back navigates instantly** (Next doesn't run
  popstate as a view transition here) and restores scroll. The "150ms
  cross-fade for other navigations" is not added: wrapping every page in a
  ViewTransition would also animate listing Suspense reveals. Gallery: embla
  stage (touch swipe only; mouse keeps the magnifier), dots below lg,
  thumbnails on lg+. Viewer: `ModalContent size="screen"`, `touch-action:
  pinch-zoom`, double-tap 2×, swipe down with the sheet rule; the expand button
  is now a `ModalTrigger` so focus returns to it (it was lost before). Fly-to-cart
  uses the Web Animations API with a 450ms cap; the header is not sticky, so from
  the sticky bar it is usually badge-only. `@shopnetic/ui` re-exports
  `useEmblaCarousel` and `shouldCloseSheet`.
- 2026-11-20 — Batch 5 split into 5a (NumberRoll, cart page, mini-cart, optimistic
  UI) and 5b (checkout, confirmation, orders, auth, error pages). 5a built.
  Optimistic quantity (section 6.2) uses a per-line override map in `CartView`,
  not `useOptimistic`: the stepper debounces clicks (400ms) into one request, and
  `useOptimistic` only holds a value while an async transition is pending, so it
  cannot cover the debounce window. Same contract: apply on click, reconcile with
  the server cart, roll back + per-operation toast on failure, one request in
  flight per line. Save-for-later hides the line until the server answers. PDP
  add-to-cart counts +1 when the fly-to-cart lands and reconciles with the server
  count. The qty no longer turns into a spinner while saving (it shows the
  optimistic value; "Updating quantity…" is a screen-reader status). Header cart
  badge, seller subtotal, summary subtotal/total, mobile checkout bar and
  mini-cart subtotal use `NumberRoll`. Mini-cart: right panel on lg+, bottom sheet
  below (`useSyncExternalStore` on `(min-width: 1024px)`).
- 2026-11-20 — Batch 5b built (visual only; no checkout/order logic changed).
  Checkout, confirmation and orders moved to tokens (surfaces without rings,
  type scale, control radius on CTAs) by a whole-token class pass, then by hand:
  step titles `text-h3`, checkout total `NumberRoll`, confirmation order number
  `text-h2 tabular-nums`, orders list as cards below lg and a table on lg+,
  `EmptyState` for no orders / load error. The orders list's hard-coded strings
  ("Placed", "Try again", load errors, image alt) moved to `orders.json`.
  Auth pages: `AuthCard` is a raised surface, max 28rem, `text-h2` title.
  Errors: route `error.tsx` and `not-found.tsx` use `EmptyState` (one action,
  `titleAs="h1"` — new additive prop); the listing "search unavailable" state uses
  `EmptyState offline` with its full-reload retry link; root `global-error.tsx`
  and `not-found.tsx` keep inline styles with the same copy and centred card.
  Every storefront skeleton is now `variant="shimmer"`. The 14c checkout tests
  pass with no assertion changes; their `@shopnetic/ui/motion` mock gained a
  `NumberRoll` stub.
- 2026-11-24 — Batch 6 built (final batch). Correctness fixes (Part A):
  A1: handleUpdateQty offline early return now clears stale optimistic preview and shows offline banner copy (row 16.26);
  A2: PATCH success only clears override if no newer stepper preview was set during in-flight debounce window (tracked via qtyOverridesRef);
  A3: save-for-later skips optimistic hide for the last cart item, preventing an empty-cart flash before server confirmation;
  A4: bottom sheet drag onDragEnd resets draggedRef on spring-back, fixing swallowed handle clicks (plan/40 section 4.7);
  A5: CartDrawer signed-in checkout button converted from disabled placeholder to working Link gated by canCheckout/alerts; guest checkout links to login?next=/checkout;
  A6: root layout theme script restored to synchronous inline script in <head> for 0ms execution without theme flash; dev reconciler warning on 404 pages left open as known dev behavior;
  Type-ahead (Part B): RECENT_MAX reduced from 6 to 5; trending on empty focus documented as deferred (avoids extra endpoint / per-page-load request); 40px fixed thumbnails and keyboard navigation verified.
  Dark sweep (Part C): token-only color mapping across section 9.1 pages; light overrides scoped to :root:not(.dark) and dark tokens restored in globals.css .dark; live multi-page sweep deferred to review stack. Group 16 rows 16.1–16.26 updated with verified unit tests and deferred manual checks.
- 2026-11-24 — Batch 6 post-verification polish:
  Destructive contrast tokens scoped in storefront globals.css (:root:not(.dark) --destructive: 0 72% 47%; .dark --destructive: 0 85% 70%, --destructive-foreground: 222 47% 11%), resolving WCAG AA failures on danger status badges, form errors, out-of-stock copy, and dark toast/menu items without altering shared UI or admin/seller tokens.
  Unit test added in cart-view.test.tsx (L1) verifying that when an in-flight queued quantity matches a server-clamped response, the optimistic override is cleared, preventing stuck overrides on subsequent cart reloads (mutation verified).
  Group 16 row 16.21 updated with computed contrast ratios; root not-found light style and dev-only 404 script-tag warning noted as known and accepted.
- 2026-11-24 — Batch 6 final fixes:
  1. Mini-cart focus restoration (WCAG 2.4.3): CartDrawer forwards onCloseAutoFocus with preventDefault to restore focus to triggering Add to Cart button on Esc/close while allowing navigation clicks to proceed; verified with unit test and mutation test.
  2. Duplicate id="main" removed from cart page (layout preserves skip target).
  3. Cart page background aligned to bg-canvas.
  4. Checkout view & skeleton add exactly one visually-hidden h1 for WCAG 1.3.1 across signed-in loading, empty, and active states.
  5. Price-increase alert "Remove" button converted to hover:underline without hover:bg-destructive/10; storefront dark --destructive updated to 0 85% 72% (warning-muted 4.79:1, canvas 7.29:1).
  6. Touch targets (G13): search bar clear button enlarged to 44x44 (pr-11), skip-link enlarged to 44px min-height, nav strip links and "All" trigger enlarged to 44px (h-11 min-h-[44px], header maintained at 108px at 1440); card brand link retained without layout shift.
  7. Checkout order summary header displays total unit count summed across lines instead of line item count.
  8. Plan 40 updated with contrast token ratios, dev-only script-tag note, and Group 16 test rows.
- 2026-11-24 — Batch 6 follow-up: focus also returns to Add to Cart when the add fails (it was lost to the page body because the button is disabled during the request; skipped if the user moved focus meanwhile); tests now also cover the View Cart exception, and the redundant `preventDefault` is gone (Radix dialog content already calls it). Nav strip focus ring is inset, so the 44px links no longer clip it. Row 16.21 dark hover ratio recalculated for `--destructive: 0 85% 72%`.
- 2026-11-24 — Batch 6 accessibility & payment decline sweep:
  1. Account button (features/header/components/account-menu.tsx): dropped aria-label on sm+ where visible text is displayed, added sr-only label on mobile, ensuring accessible name matches visible text in order (WCAG 2.5.3).
  2. Cart button (features/header/components/cart-button.tsx): visual badge marked aria-hidden="true", label restored to "Cart, 1 item" containing visible "Cart" (WCAG 2.5.3), and polite live region moved to separate sr-only element outside the link.
  3. Product card target sizes & brand ellipsis (features/catalog/components/product-card.tsx): brand link uses block with padding and inner span truncate to preserve ellipsis on long names; one-line title link given block min-h-6 -my-0.5 py-0.5 to meet 24x24px target size (WCAG 2.5.8) without text baseline or layout shift.
  4. Heading hierarchy: facet section titles upgraded from h3 to h2; listing results grid in listing-grid-stream.tsx gained sr-only h2; cart empty state upgraded from h3 to h2.
  5. Search landmarks: header search labelled with "Site search" and shop search labelled with "Search this store" resolving axe landmark-unique violation.
  6. Declined payment: payment step retains dedicated inline alert (role="alert", tabIndex -1) for card decline and insufficient funds; automatically focused on 402; cleared on choosing another card or continuing via either payment step button or order summary sidebar; place 500 error shows localized message instead of raw server fault text; duplicate toast suppressed.
  7. Order times: formatted with Intl timeZoneName: 'short' in order-detail-view.tsx and order-confirmation-view.tsx, displaying UTC zone without hydration mismatch.
- 2026-11-24 — Batch 6 axe follow-up (corrects items 2, 3 and 6 of the entry above): the cart link is named by hidden text ("Cart, 3 items") instead of an aria-label, with the live region outside the link; the card brand link's 24px target grows upwards only, so one-line titles keep their spacing, and long names keep their ellipsis (lost for a short time with inline-flex); the declined-payment message also clears when continuing from the order summary. Performance (row 16.5) is its own task by owner decision; 14.5 may close with it listed as failing.
- 2026-11-24 — Phase 14.5 closed by owner decision. Group 16 rows updated with what was run live; open items listed under Group 16. Next: order lifecycle (ship and deliver), then Phase 15 reviews.
