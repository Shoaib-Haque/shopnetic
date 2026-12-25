# 54 — Storefront redesign ("aisles")

Status: **Direction decided 2026-12-25, nothing built.** Owner decisions SR-D1 to SR-D7 are taken.
The proposals in section 5 still need the owner's OK, except SR-P2 (accepted as part of SR-D5).
Build starts after the fraud engine and before launch (SR-D4).
Replaces the look defined in `40` (Phase 14.5) once built; `40` stays the record of today's look.
Related: `04` buyer features, `09` section 5 (design system), `10` (SEO, budgets), `20` (speed
targets), `26` (categories, media), `28` (loading), `49` (campaigns), `LAUNCH-READINESS` LR-13.

Shorthand in this file: **SR-D** = owner decision, **SR-P** = Claude's proposal waiting for the
owner's OK, **SR-Q** = open question, **SR-T** = technical note, **SR0…SR8** = build batches.
**PDP** = product page. **Cutout** = product photo with a transparent background. **Aisle** = a
top-level department with its own colour. **LCP** = time until the largest element is visible.
**RM** = the browser's "reduce motion" setting.

---

## 1. The idea

Today's storefront is white cards on a grey canvas with a teal bar: tidy, but like many other shops.
The new look gives **each department its own colour and puts the product straight on that colour**.
There are no cards, borders or shadows around products. Colour also tells you where you are: the
same yellow is on the Kitchen link, the Kitchen page, its tiles, its product page and the cart line.

Five things make the look. If one is dropped, check that the rest still holds together:

1. **Colour per department**, edge to edge, tiles touching with no gaps.
2. **Large product on the colour**, with its own soft shadow.
3. **The price as a graphic**: big, bold, narrow digits with small raised cents.
4. **One typeface in different widths** (Archivo): wide for headings, narrow for prices.
5. **The aisles** on the home page: five tall colour panels; the one you point at opens.

Everything else stays quiet on purpose: white page, dark ink, one dark button style.

## 2. The mockup (the reference)

Saved in the repo, because `tmp/` is not in git and can be lost:

- Open `plan/54-storefront-redesign/mockup/index.html` in Chrome.
- Screenshots: `plan/54-storefront-redesign/mockup/screens/` (desktop 1440, mobile 390).
- Working copy: `tmp/storefront-modern/`. If the two differ, the copy in `plan/` counts.

| Page | What it shows |
| --- | --- |
| `index.html` | Aisles, flash sale strip, mixed-size tile grid, three shops, "Where you left off" |
| `category.html?a=kitchen` | Department header, filters, sorting, tiles with add to cart |
| `product.html?id=60` | Colour stage with zoom, seller choice, bought together, reviews, sticky buy bar |
| `cart.html` | One parcel per shop, summary |
| `checkout.html` | Three steps that fold up, confirmation page |
| `sale.html` | Large countdown, "claimed" bars |
| Any page | `/` opens full-width search, cart drawer, dark mode |

Checked in Chrome on 2026-12-25: add to cart, filters, sorting, search, size choice, seller choice,
checkout to confirmation and dark mode work without script errors; no sideways scroll at 360, 768,
1024 and 1920. **Not checked:** Firefox, Safari, screen reader, speed.

The mockup still shows the three-colour logo; the real store keeps today's (SR-D7).
The mockup is a picture of the look, not code to copy. Shop names, ratings, reviews, "claimed"
figures, delivery dates and "free returns for 30 days" in it are made up.

## 3. Owner decisions

| # | Decision |
| --- | --- |
| SR-D1 | The mockup of 2026-12-25 is the base for the new storefront look. |
| SR-D2 | Write the plan before any more design or code. |
| SR-D3 | **Whole look:** department colours, large products on colour, big prices, new font and the opening aisles, on every page. |
| SR-D4 | **After SD3–SD6 and the fraud engine, before launch.** Buyers only ever see the new look; launch waits for it. |
| SR-D5 | **Seller photos: both ways.** First the second tile style for photos with a background. Later automatic background removal, which the seller can refuse. |
| SR-D6 | **Teal stays the brand colour** for links and focus on white; main buttons become dark ink. |
| SR-D7 | **Today's logo stays.** The three-colour logo in the mockup is not used. |

## 4. Open questions for the owner

SR-Q1 to SR-Q6 were answered on 2026-12-25 (SR-D3 to SR-D7). Still open:

| # | Question | When it is needed |
| --- | --- | --- |
| SR-Q7 | Which tool removes backgrounds: a paid service (cost per picture) or a model on our own server? | Before SR8 |
| SR-Q8 | Is the removal on by default, with the seller able to turn it off per picture, or does the seller ask for it? | Before SR8 |

## 5. Proposals

| # | Proposal |
| --- | --- |
| SR-P1 | **Tokens first.** All colours, widths and sizes become storefront tokens. No raw values in feature code (`40` rule 1, `CODING-RULES` G1). |
| SR-P2 | **Accepted (SR-D5). Two tile styles.** Cutout: product on the aisle colour. Photo: the picture fills the top of the tile edge to edge, with name and price on the colour below. Same size, so they mix in one grid. |
| SR-P3 | **Colour belongs to the top-level department.** Subcategories, tiles, PDP and cart lines inherit it. New departments get the next palette colour; staff can change it. |
| SR-P4 | **Colour is never the only signal.** The department name is always written too. |
| SR-P5 | **Aisles are for pointer and touch.** They open on hover, click, tap and keyboard. They never move by themselves. |
| SR-P6 | **Admin and seller portals do not change**, as in `40` rule 3. |
| SR-P7 | **No new libraries.** `framer-motion` and `embla` are already in `@shopnetic/ui`. |
| SR-P8 | **Build next to the old look behind a switch**, compare on review, and switch over when SR1–SR5 are all done, so buyers never see a mixed shop. |
| SR-P9 | **Speed is a pass condition**, not a later task (section 8). |
| SR-P10 | **No page loses a feature.** Section 7 is the checklist. |

## 6. Main risk: real sellers' photos

The look was judged with clean cutouts only. Real sellers will upload photos with white, grey or busy
backgrounds. If the photo tile (SR-P2) looks weak, the whole direction is weak, so **SR0 tests this
before anything is built**.

| Way | Good | Bad |
| --- | --- | --- |
| Photo tile (**first**, SR1) | No cost, works for every photo, nothing can go wrong with the picture | Less striking |
| Remove the background at upload (**later**, SR8) | Every product gets the full look | Cost or a heavy model; bad edges on hair, glass and white items; the seller must be able to refuse it |
| Ask sellers for cutouts (not chosen) | Best quality | Many sellers cannot make them |

For either, the upload job needs to store whether a picture is a cutout (it has transparent pixels
around the product). `MediaAsset` has no such field today. White products on light colours, and
products close to their aisle colour (red on orange), need a look in SR0.

The scale seed's pictures show real brands (Nike, Apple, Prada). Fine for testing; image rights must
be settled before any public use.

## 7. What the mockup does not show (must still work)

- **Products:** colour and size options with their own pictures, video, many pictures, out of stock,
  low stock, volume prices, digital goods and licence keys, public coupons, spend tiers and buy X get
  Y, compare table, Q&A, shop policies, reports.
- **Lists:** full filters from search, pages, brand pages, shop pages, "Featured" slots, no results.
- **Cart and checkout:** saved for later, unavailable items, price and stock alerts, guest cart,
  promo codes, points, wallet, saved cards, 3-D Secure, cash on delivery, delivery zones.
- **Account:** orders, tracking, returns, messages, points, wallet, downloads, notifications, privacy.
- **Everywhere:** notification bell, skeletons, error and offline messages, long titles, long
  translations, zoom at 200 %, RM.

## 8. Technical notes (from the code, 2026-12-25)

- **SR-T1 Tokens.** Tokens sit in `packages/ui` (`tokens.css`), `packages/config/tailwind/preset.js`
  and `apps/storefront/src/styles/globals.css`. New ones go in the storefront file only.
- **SR-T2 Font.** Today Inter through `next/font/google`. Archivo is free (SIL Open Font License);
  one file with weight and width is about 90 KB (latin). It replaces Inter, so only one font loads.
- **SR-T3 Department colour.** `catalog.category` has no colour field. Add a nullable one that names
  a palette token, not a free colour, so contrast stays safe. Expand-only migration, admin field,
  and the colour name in the search document (needs a reindex).
- **SR-T4 Add to cart on a tile.** The search document has `buyBoxWinnerOfferId` but no variant
  count, so a tile cannot know if a choice is needed. `40` left quick-add out for this reason. Add
  `variantCount`; with more than one variant the button opens the PDP.
- **SR-T5 Tile data we have:** title, price, old price, rating, seller name, seller count, stock,
  campaign, claimed %. **Missing:** delivery date. The mockup's "Arrives in 2 days" filter is
  therefore out unless a new source is added.
- **SR-T6 Seller choice on the PDP** and the picture flying from list to PDP (`ProductMorph`) exist
  already and are restyled, not rebuilt.
- **SR-T7 Server first.** Header, tiles and PDP text stay server components. Only the aisles, zoom,
  countdown and fly-to-cart are client islands. All aisle links are in the HTML for search engines.
- **SR-T8 Speed baseline is bad.** `40` closed with the home page at LCP 3.2–5.2 s and 351–361 KB of
  JS against a target of 2.5 s. The redesign must not add to that. Measure first in SR0. Only the
  first aisle's picture loads early; the others load after it.
- **SR-T9 Contrast, measured** for ink `#0d1f2b` on each aisle colour (WCAG AA needs 4.5):

| Aisle | Light | Ink on it | Dark mode | Ink on it | Old price, light / dark |
| --- | --- | ---: | --- | ---: | ---: |
| Kitchen | `#ffcf3f` | 11.4 | `#efbf30` | 9.7 | 5.6 / 5.1 |
| Home | `#8fd6b3` | 10.0 | `#7cc6a1` | 8.4 | 5.1 / 4.5 |
| Tech | `#9bd0f4` | 10.2 | `#86bfe5` | 8.5 | 5.1 / 4.6 |
| Sport | `#ff9166` | 7.6 | `#f3835a` | 6.6 | 4.5 / **4.1 fails** |
| Style | `#f8b5cb` | 10.0 | `#e9a3ba` | 8.3 | 5.1 / 4.6 |

  Text on an aisle colour is always ink. White (1.5–2.2) and the brand teal (2.7–4.1) both fail there.
  The old price is ink at 72 %; raise it to at least 80 %, which also fixes Sport in dark mode.

## 9. Batches (draft)

| Batch | Contents | Done when |
| --- | --- | --- |
| **SR0** Proof | Photo tile and PDP with ordinary photos in the mockup; hard cases (white item, red on orange, long title, no photo); speed measured on today's store | Owner says the look holds with real photos. **If not, stop here.** |
| **SR1** Foundations | Tokens (teal links, ink buttons), font, today's logo, department colour (SR-T3), buttons, price, both tiles, header, footer, search panel, the switch (SR-P8) | Admin and seller screenshots unchanged |
| **SR2** Home and lists | Aisles, sale strip, tile grid, department, search, brand and shop pages, quick-add (SR-T4) | Filters, slots and rails all still there |
| **SR3** Product page | Stage, zoom, options, seller choice, bought together, reviews, Q&A, sticky buy bar | Every product type in section 7 checked |
| **SR4** Cart and checkout | Drawer, cart by parcel, checkout, confirmation | Full test purchase per payment type |
| **SR5** Campaigns | Flash sale and event pages, countdown, reminders | Before, during, after and sold out checked |
| **SR6** Account | Orders, returns, messages, wallet, points, downloads, sign-in, empty and error pages | No page left in the old look |
| **SR7** Switch over | Speed, screen reader, Firefox and Safari pass, then remove the old look and the switch | Section 10 passes on review |
| **SR8** Background removal | Automatic removal at upload (SR-D5), preview for the seller, keep the original, seller can refuse | SR-Q7 and SR-Q8 answered; bad cutouts fall back to the photo tile |

SR1 to SR5 must be finished before the switch is turned on for buyers. SR8 does not hold up launch
unless the owner says so: the photo tile covers every product without it.

## 10. UI Tests Specification

Draft; steps get exact data when each batch is designed. Run at 390 and 1440, light and dark.

### Group A: Look and navigation

| # | Test | Expected |
| --- | --- | --- |
| A1 | Open the home page | First aisle open, five names readable, no text cut off |
| A2 | Point at, click, tap and tab to each aisle | It opens, the others close, its link works |
| A3 | Open a department, a subcategory and a product in it | Same colour on all three |
| A4 | Grid with cutouts and ordinary photos mixed | Same tile size, names and prices line up |
| A5 | Product without a photo, 200-character title, price above $10,000 | Nothing overlaps or is cut off |
| A6 | Switch System, Light, Dark | No flash; aisle colours and text stay readable |

### Group B: Buying

| # | Test | Expected |
| --- | --- | --- |
| B1 | Add from a tile, one variant | Count goes up, picture flies to the cart |
| B2 | Add from a tile, several variants | PDP opens, nothing is added |
| B3 | PDP: pick another seller | Price, delivery and cart line follow that seller |
| B4 | PDP: add without choosing a size | Clear message, nothing is added |
| B5 | Cart with three shops | Three parcels, each with its own delivery date |
| B6 | Buy as guest and as buyer with coupon, points and saved card | Order placed; totals match the old look |

### Group C: Accessibility and speed

| # | Test | Expected |
| --- | --- | --- |
| C1 | Keyboard only, home to order placed | Focus always visible, no trap |
| C2 | Screen reader on aisles, tile, seller choice, countdown | Names and prices read once; countdown not read every second |
| C3 | RM on | No movement, everything still works |
| C4 | Text contrast on every aisle colour, light and dark | 4.5 or more |
| C5 | Lighthouse mobile: home, department, PDP | LCP 2.5 s or less, CLS 0.1 or less, JS not above the SR0 baseline |
| C6 | Firefox and Safari, home to checkout | Same as Chrome |

### Group D: Loading, error and network resiliency (always last)

| # | Test | Expected |
| --- | --- | --- |
| D1 | API delay 3 s on lists and PDP | Skeleton in the tile shape and aisle colour, no jump |
| D2 | Double-click add and pay | One item, one order |
| D3 | API error 500 on home, list and PDP | Message with "Try again", no blank page |
| D4 | Offline, then add from a tile | Offline message, count goes back |
| D5 | Product picture fails to load | Placeholder on the colour, name and price still shown |

## 11. Next step

The owner says yes or no to the proposals SR-P1 and SR-P3 to SR-P10. SR0 only touches the mockup, so
it can run at any time, even before SD3–SD6; SR1 waits for the fraud engine.

## 12. Change log

- 2026-12-25 — Draft written from the mockup and the talk with the owner. Mockup saved in
  `plan/54-storefront-redesign/mockup/`. No status counts changed.
- 2026-12-25 — Owner answered SR-Q1 to SR-Q6: SR-D3 to SR-D7 added, SR-P2 accepted, SR8 (background
  removal) and SR-Q7, SR-Q8 added.
