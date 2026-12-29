# 54 — Storefront redesign ("aisles")

Status: **All proposals SR-P1–SR-P19 approved by owner 2026-12-25. SR0 proof complete; SR1–SR6 implemented behind `STOREFRONT_REDESIGN` switch (unstaged, awaiting review & switch-over).** Owner decisions SR-D1 to SR-D17 are taken.
Build starts after the fraud engine and before launch (SR-D4).
Replaces the look defined in `40` (Phase 14.5) once built; `40` stays the record of today's look.
Related: `04` buyer features, `09` section 5 (design system), `10` (SEO, budgets), `20` (speed
targets), `26` (categories, media), `28` (loading), `49` (campaigns), `LAUNCH-READINESS` LR-13.

Shorthand in this file: **SR-D** = owner decision, **SR-P** = Claude's proposal waiting for the
owner's OK, **SR-Q** = open question, **SR-T** = technical note, **SR0…SR9** = build batches.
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

1. **Colour per department.** Big colour areas (aisles, department header, product stage, sale strip) run
   edge to edge. Product grids and rows have side margins, small gaps and round corners (SR-D18).
2. **Large product on the colour**, with its own soft shadow.
3. **The price as a graphic**: big, bold, narrow digits with small raised cents.
4. **One typeface in different widths** (Archivo): wide for headings, narrow for prices.
5. **The aisles** on the home page: five tall colour panels; the one you point at opens.

Everything else stays quiet on purpose: white page, dark ink, one dark button style.

## 2. The mockup (the reference)

Saved in the repo, because `tmp/` is not in git and can be lost:

- Open `plan/54-storefront-redesign/mockup/index.html` in Chrome.
- Screenshots: `plan/54-storefront-redesign/mockup/screens/` (desktop 1440, mobile 390).
- Working copy: `tmp/storefront/modern/`. If the two differ, the copy in `plan/` counts.

| Page | What it shows |
| --- | --- |
| `index.html` | Aisles, Shop by department, flash sale strip, staff row, Trending (mixed-size grid), Top deals, New arrivals, three shops, "Sell on Shopnetic", "Where you left off" |
| `category.html?a=kitchen` | Path, department header, staff banner, best sellers, filter panel with department tree and counts, sorting, more products on scroll. `&s=Baking` shows a subcategory |
| `search.html?q=apple` | Results with the same filters and a row of suggestions; `q=zzzz` shows "Popular right now"; `v=new`, `v=deals`, `v=trend`, `v=all` are the "View all" pages |
| `product.html?id=60` | Path, colour stage with zoom, full-size picture viewer, product details, seller choice, bought together, reviews, sticky buy bar |
| `cart.html` | One parcel per shop, summary |
| `checkout.html` | Three steps that fold up, confirmation page |
| `sale.html` | Large countdown, "claimed" bars |
| Any page | "All departments" menu, phone menu (☰), `/` opens search with a department picker, cart drawer, dark mode |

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
| SR-D8 | **A campaign banner takes over an aisle.** While it runs it is the first, open aisle in its own colour; when it ends, the normal department returns. |
| SR-D9 | **Staff fill the aisles, with automatic backup.** Staff pick a headline and three products per aisle; if nothing is picked or an item sells out, best sellers fill in. |
| SR-D10 | **Five aisles plus an "All departments" link.** Staff choose which five. |
| SR-D11 | **A wishlist is built with the redesign** (heart on tiles and PDP, wishlist page). It was planned for after launch (`21` Phase 3); `40` D3 had left it out. |
| SR-D12 | **Sellers can upload product photos, before the redesign starts** (SR-T18). The JPEG fix and the small-photo warning go with it. |
| SR-D13 | **ZIP code for visitors.** A "Deliver to" ZIP code in the header, remembered on the device. PDP and cart show the delivery date and shipping cost without signing in (SR-T19). |
| SR-D14 | **Better tiles:** colour dots, and a second photo on hover or swipe (SR-T20). |
| SR-D15 | **Rating filter ("4 stars and up"), sort by rating, and one viewer for all review photos** of a product (SR-T21). |
| SR-D16 | **Size guide plus fit votes.** A size table next to the size buttons; reviews ask "runs small, true to size, runs large" and the PDP shows the result (SR-T22). |
| SR-D17 | **Apple Pay and Google Pay: test first, then decide** (SR-T23). Until then cards only (`44` SP-D4). |
| SR-D18 | **Margins: choice B (2026-12-25).** Big colour areas full width; product grids and rows with side margins, small gaps and round corners. |
| SR-D19 | **Bring back what the redesign dropped (2026-12-25).** The 15 points in section 7 return in the new style, first in the mockup, then in code. |
| SR-D20 | **Direction for the last design step (2026-12-29), not built yet.** The product sits on a pale tint of its department colour; the strong colour stays on the banner, the department tiles and the page headings (changes SR-P2). Equal tiles on department and search pages. An "On sale" filter. Quick price buttons next to the min and max boxes. **Not taken:** eight colours, brighter labels, large lead panels, a second design key. **Why:** a strong colour behind a photo tints it (a steel pot looks gold, a white mixer yellow), and tiles of different sizes are hard to compare. The owner still wants to see before/after pictures with the same products before it is final. |
| SR-D21 | **Take what helps from the colour demo (2026-12-29), not built yet.** The owner asked to add what suits our shop without losing anything we already do better. The choice is points M1 to M13 in section 7. Built together with SR-D20 as batch SRM. |

## 4. Open questions for the owner

SR-Q1 to SR-Q6 were answered on 2026-12-25 (SR-D3 to SR-D7). Still open:

| # | Question | When it is needed |
| --- | --- | --- |
| SR-Q9 | Wishlist: does it work for guests too, and are they asked to sign in later? (Baymard 2026: 89 % of shops do not let guests save; it advises to allow it.) | Before SR4 design |
| SR-Q10 | Wishlist: are price-drop and back-in-stock alerts part of it (`29` describes them), or later? | Before SR4 design |

Answered on 2026-12-28: SR-Q7, backgrounds are removed by a model on our own server, not a paid service. SR-Q8, removal is on by default and the seller can go back to the original for each picture. SR-Q11, subcategories on home are text links, up to four per department. SR-Q12, the picture
flying to the cart and the photo growing from tile to product page are back; no rolling number, no rows fading in.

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
| SR-P8 | **Build next to the old look behind a switch**, compare on review, and switch over when SR1–SR7 are all done, so buyers never see a mixed shop. |
| SR-P9 | **Speed is a pass condition**, not a later task (section 8). |
| SR-P10 | **No page loses a feature.** Section 7 is the checklist. |
| SR-P11 | **One banner in the aisles.** Today's home hero is a carousel of up to 5. The first live banner by position gets the aisle; the others show as a strip under the aisles. No carousel. |
| SR-P12 | **Sellers see their tile before saving a photo**, in both tile styles, with three short photo tips. This is the one seller-portal change (exception to SR-P6). |
| SR-P13 | **Trust block next to the buy button:** delivery date, return rule of this product, seller rating, safe payment. Real data only, nothing made up. |
| SR-P14 | **Everything outside the pages follows the look:** emails, link preview pictures, browser icon, "not found" and error pages. PDFs stay as they are. |
| SR-P15 | **Measure before and after:** add-to-cart rate, purchase rate, home-to-product clicks. The baseline is taken on the old look. |
| SR-P16 | **"Lowest price in 30 days" on the PDP**, only when it is true. The price history exists (`49` CM-T3). Text only, no small chart: a chart needs explaining and most prices rarely change (SR-T15). |
| SR-P17 | **Quick-pick sheet.** "Add" on a tile with several variants opens a small sheet (options, price, stock, seller, "Add to cart", "Full details") instead of the PDP, so the buyer keeps their place in the list. Replaces the last line of SR-T4 if accepted. |
| SR-P18 | **Department colour on orders.** Parcel cards on the confirmation, order list and order page carry the colour of their main department, with its name written (SR-P4). |
| SR-P19 | **Digital goods look different at a glance:** a ticket-shaped tile edge next to today's text badge. CSS only. |

SR-P16 to SR-P19 come from a list of ten ideas by Gemini (2026-12-25), checked against this plan and
the code. The rest:

| Idea | Outcome |
| --- | --- |
| Cart hint "switch seller, get fewer parcels" | **After launch.** A strong idea for a shop with many sellers, but it must compare shipping, coupons, volume prices, stock and delivery date before it may promise a saving. Needs its own plan. |
| Search that understands "red shoes under 50" | **After launch.** Start with the price limit only; colour and "gift" words guess wrong too easily. |
| Compare tray for any three products | **After launch.** The PDP already has a compare table (`52`). |
| Photo with price pins ("shop the scene") | **After launch.** Staff must make and maintain a photo per aisle. |
| Letters that widen on hover | **No.** Changing letter width moves the text around it and works against the CLS limit (C5) and the steady tile grid (SR-T14). |
| Aisles ordered per buyer | **No.** Staff choose the five aisles and their order (SR-D9, SR-D10); a home page per buyer also cannot be cached as one page. Personal rails exist (`52`). |
| Phone vibration on taps | **No.** Not supported by Safari on iPhone, so most phone buyers in the US would never feel it. |

### Checked against outside research (2026-12-25)

Sources: Baymard's public articles on product page, navigation, product lists, mobile, apparel and cart
abandonment (2025 and 2026, free parts only), and Stripe's figures on wallets (its own data).

| Finding | Outcome |
| --- | --- |
| Extra costs are the top reason to leave checkout (40 %) | SR-D13 |
| 73 % of mobile shops do not show all colours in lists; 80 % show too few pictures | SR-D14 |
| 51 % miss one of the five main filters; 57 to 63 % do not let buyers go through review photos | SR-D15 |
| 82 % of clothing shops give too little size information | SR-D16 |
| Forced sign-up stops 18 % of buyers | Stays as decided (`22` Q4: no guest checkout); keep sign-up short in SR7 |
| Price per unit (81 % miss it) | Not chosen by the owner; possible later |
| Gift options on the PDP (78 % miss it) | Not planned; gift wrap needs seller work |
| Say where you are in the menu (94 to 96 % do not) | Covered by the department colour; also mark it in the mobile menu (SR1) |

## 6. Main risk: real sellers' photos

The look was judged with clean cutouts only. Real sellers will upload photos with white, grey or busy
backgrounds. If the photo tile (SR-P2) looks weak, the whole direction is weak, so **SR0 tests this
before anything is built**.

| Way | Good | Bad |
| --- | --- | --- |
| Photo tile (**first**, SR1) | No cost, works for every photo, nothing can go wrong with the picture | Less striking |
| Remove the background at upload (**later**, SR9) | Every product gets the full look | Cost or a heavy model; bad edges on hair, glass and white items; the seller must be able to refuse it |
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
- **Lists:** full filters from search (the mockup's four chips are only a sketch; filters get their own
  design round in SR2), pages, brand pages, shop pages, "Featured" slots, no results.
- **Cart and checkout:** saved for later, unavailable items, price and stock alerts, guest cart,
  promo codes, points, wallet, saved cards, 3-D Secure, cash on delivery, delivery zones.
- **Account:** orders, tracking, returns, messages, points, wallet, downloads, notifications, privacy.
- **Everywhere:** notification bell, skeletons, error and offline messages, long titles, long
  translations, zoom at 200 %, RM.

### Dropped by the first build, found 2026-12-25 (SR-D19)

Old and new look compared on review: home, category, search, product, brand and departments pages, at
1440 and 390. Cart, checkout and account were compared on 2026-12-25: **nothing was dropped there**, they only still wore the old style (see SR5a in the change log). SRR-1 (points 1 to 3),
SRR-2 (points 4, 5, 10 to 13) and SRR-3 (points 6 to 9, 14, 15) are built, review check open. The mockup shows all except point 13.

| # | What is missing in the new look | Batch |
| ---: | --- | --- |
| 1 | "All" menu with every category. Now a large menu: departments in their colours with subcategories | SRR-1 |
| 2 | Phone menu (☰): account, departments, shop links, help | SRR-1 |
| 3 | Department picker in the search | SRR-1 |
| 4 | Filter panel with department tree and counts; a "Filters" drawer on phones | SRR-2 |
| 5 | Visible path (Home / Kitchen / Baking) on category pages | SRR-2 |
| 6 | "Shop by department" on home, from the real categories (the five aisles are fixed in the code until SR-T11) | SRR-3 |
| 7 | Trending, Top deals and New arrivals as own rows with "View all" | SRR-3 |
| 8 | Title and link of the rows staff make in Slots | SRR-3 |
| 9 | "Sell on Shopnetic" section | SRR-3 |
| 10 | Staff category banner (`49`) and best sellers row (`52`) | SRR-2 |
| 11 | Suggestions in search results and "Popular right now" (`52`) | SRR-2 |
| 12 | More products on scroll, with page links kept for search engines | SRR-2 |
| 13 | Recording a search (`52` RC-T3) and the `ItemList` data for search engines (`10`) | SRR-2 |
| 14 | Full-size picture viewer and "Product details" | SRR-3 |
| 15 | Footer: New arrivals, Today's deals, All products, account links, "Suggestions and your history", Back to top | SRR-3 |

Found while building SRR-1, also brought back: recent searches, completions and matching categories in
the search, Ctrl/⌘ K, arrow keys, and clear messages for offline and server errors.

New with it: the current department is marked, and the department row hides on the way down and
returns on the way up.

### Second comparison with the old look, 2026-12-28 (batch SRL)

The original storefront (`19228bfa`) and the new look (`d50d17f5`) were compared twice in the code, separately,
and the two lists were merged. Points marked B were also seen in the browser on review; the others come from the code.
L = a point of this list. **All 23 are built and checked on review in Chrome, desktop and phone (2026-12-28). Open: L22 with a real upload, speed (C5), Firefox, Safari and a real phone.**

| # | What is missing or wrong in the new look | What we build | Batch |
| ---: | --- | --- | --- |
| L1 | B: phone product page: the "Buy options" bar covers the bar with "Add to cart" | One bar per screen size: "Add to cart" below 768 px, "Buy options" above | SRL-1 |
| L2 | Product page photos: no swipe, no previous and next arrows, no "2 / 5", no preview on hover over a small photo, zoom 1.6 instead of 2 | All five back on the colour stage | SRL-1 |
| L3 | B: a tile without an offer shows $0.00 | "Unavailable" when there is no price above zero | SRL-2 |
| L4 | B: "3 offers from $25" lost the price; offers and seller disappear when a product has ratings | Rating line and seller line both show; the price is back | SRL-2 |
| L5 | B: brand name is not a link; campaign tiles show no brand | Link to the brand page on both tiles | SRL-2 |
| L6 | "Deal sold out" is missing on normal tiles | Back under the price | SRL-2 |
| L7 | "Instant download" or "Licence key" is hidden on sale or when out of stock | Own badge next to the other one | SRL-2 |
| L8 | Stars on tiles have no spoken text | "Rated 4.0 out of 5, 12 ratings" for screen readers; one star stays | SRL-2 |
| L9 | Live campaign: the clock stays at 00:00:00 and the page does not refresh | "Ended" and a refresh, as in `49` CM-T36 | SRL-3 |
| L10 | Staff banners on home have no "starts in" or "ends in" | Back on the panel and on the wide pictures | SRL-3 |
| L11 | B: subcategories are missing in "Shop by department"; a department without a picture shows an empty space | Letter mark for no picture; up to four subcategories as text links | SRL-3 |
| L12 | Row arrows stay active at the first and last tile | Switched off at the ends | SRL-3 |
| L13 | B: the searched words do not stay in the header | Shown in the search field on the results page | SRL-4 |
| L14 | One recent search cannot be removed | x button and Delete key | SRL-4 |
| L15 | Search has no clear button, no Search button and no bold matching letters; a product without a picture shows an empty space | All back | SRL-4 |
| L16 | Search says nothing about the number of results to screen readers, and its shortcut is not announced | Spoken count and `aria-keyshortcuts`; arrow keys stay as they are | SRL-4 |
| L17 | Search and cart in the header do nothing without JavaScript | Real links to the search page and to the cart, opened as panels when JavaScript runs | SRL-4 |
| L18 | Cart button: no "99+", a changed count is not spoken | Both back | SRL-4 |
| L19 | Phone menu: the sign-in buttons jump in after loading | Placeholder while the session loads | SRL-4 |
| L20 | Confirmation says "thank you" in two main titles; a shop page shows its name and text twice | One main title and one header each | SRL-5 |
| L21 | Fixed English text: confirmation title, "Independent seller", review photo viewer | Translation messages (CODING-RULES L1) | SRL-5 |
| L22 | Uploaded photos load as one large file, without the small AVIF and WebP files and the blurred preview | `ResponsiveImage` on the product page and wherever the data has the files. Check tiles first: the search document has only an address | SRL-6 |
| L23 | Picture flying to the cart (test B1 asks for it) and photo growing from tile to product page | Both, also from a tile's plus button | SRL-6 |

L22 in detail: only the product page has the small files. Tiles never had them, also not in the old look: the search
document holds one address per picture. Adding them there is a separate speed step, to decide after measuring (C5).

**Left out on purpose:** the hero carousel (section 5, "No carousel"); the product name at the end of the path (the
title is next to it); the light and dark button without "System" (the account menu and phone menu have it); the
"Shop brands" button on home (menu and footer have it); five stars on tiles, the word "Cart", the rolling number and
rows fading in.

**Not lost, checked:** cart, checkout, orders and account; search engine data, view and search counting; the other
14 points of SR-D19. Point 6 of SR-D19 is only half done (L11).

### Taken from the colour demo, 2026-12-29 (SR-D21, batch SRM)

M = a point of this list. The demo has 53 interactions. Most of what is useful was already here: search with arrow keys,
marked letters and recent searches, picture flying to the cart, zoom, sticky buy bar, compare table, undo, buy again,
order timeline, colour dots, second photo, ZIP code, points. The points below are new. **None may remove or replace
something from this section.** All of them stop or become instant when the device asks for less movement.

| # | What | Rule |
| --- | --- | --- |
| M1 | **Tile as a white card with the photo on a pale department tint** | SR-D20. In dark mode a dark card and a deep, quiet tint. Same height in a row; price and "+" on one line at the bottom |
| M2 | **Free-shipping bar in the drawer and the cart**: "$12.40 more for free shipping" | Only from the real limit of the buyer's shipping zone, so only when a ZIP code or address is known. Hidden when the zone has no limit |
| M3 | **Brands in the search panel**: up to 3 matching brands above the products | Real brands with products on sale; same arrow keys |
| M4 | **"Only 3 left" on tiles** | Real stock of the shown offer, same limit as on the product page. Never for digital goods |
| M5 | **Thin line at the top while the next page loads** | Starts only after 150 ms, so quick pages show nothing |
| M6 | **Header gets lower when scrolling down on desktop** | Search and cart stay visible; the page below does not move |
| M7 | **Popular brands row on home** | Still, not running. At least 6 brands, else hidden |
| M8 | **Round "back to top" button** on long lists, after two screens | Never over the buy bar or the cookie notice; the link in the footer stays |
| M9 | **Heart and "+" answer with one short pop** (under 250 ms) | No flying particles |
| M10 | **Order placed: the tick draws itself once** (under 1 s) | Text is there at once; no confetti |
| M11 | **Swipe closes the cart drawer and the menu on a phone** | The close button stays |
| M12 | **The timer bar of a message stops while the pointer or focus is on it** | Today the message waits but its bar runs on (`packages/ui` toast) |
| M13 | **Good shops row on home**: three shops, each with rating, a few products and a link to the shop | Shows that many sellers sell here. Real ratings from verified reviews, open shops with at least 3 products in stock, one shop per department where possible; hidden when fewer than 3 fit |

Built 2026-12-29 (M1 to M13; the check on review is open). Different from the first idea: the product stage and cart line pictures also have the tint; the dark tint is a middle grey so black products stay visible; struck price and % also show for a seller's own sale; the first quick price sets the minimum to 0 and "$200 & above" leaves the maximum empty; M2 stands per shop, because the limit counts per seller part; M12: messages keep their own time, also in admin and seller. M13 reads `GET /catalog/featured-shops`: open shops rated 4 or better with enough verified ratings and 3 products in stock, best shop per department first, hidden under 3 shops. Needs a restart of the search indexer and a full reindex.

**Not taken, and why**

| Idea | Why |
| --- | --- |
| Currency switch | The shop sells in US dollars (`22` Q1). A converted price that is not charged misleads at checkout. After launch with real multi-currency |
| "14 viewing now", invented "claimed" numbers | Not true. Campaigns already show real deal counts |
| Drifting shapes, tilting cards, buttons that follow the mouse, light that follows the mouse, turning borders, rolling numbers | They compete with the products and cost battery. The demo has 36 movements running at the same time on an idle home page |
| Hero that changes by itself, running brand row | Moves away while one reads; WCAG 2.2.2 asks for a stop button. We keep one banner (SR-P11) |
| "Motion" button | We follow the setting of the device |
| Price chart | Most prices rarely change; "Lowest price in 30 days" says the same in words (SR-P16) |
| Quick look on every tile | Our small sheet opens when options must be chosen (SR-P17); the photo and title open the page |
| Compare tray for any products, list view | After launch, as before |
| Rainbow ribbon, eight strong colours, blue-violet buttons | SR-D6, SR-D20 |
| Swinging rack, page-turning book, product with floating labels, giant word behind the banner (demo of 2026-12-29, 11:55) | Each fills most of a screen to show 1 to 7 products, needs a mouse or extra clicks, and our aisles already are the one special thing on home. The demo's home page grew by a third and now runs 64 movements at once |

## 8. Technical notes (from the code, 2026-12-25)

- **SR-T1 Tokens.** Tokens sit in `packages/ui` (`tokens.css`), `packages/config/tailwind/preset.js`
  and `apps/storefront/src/styles/globals.css`. New ones go in the storefront file only.
- **SR-T2 Font.** Today Inter through `next/font/google`. Archivo is free (SIL Open Font License);
  one file with weight and width is about 90 KB (latin). It replaces Inter, so only one font loads.
- **SR-T3 Department colour.** `catalog.category` has no colour field. Add a nullable one that names
  a palette token, not a free colour, so contrast stays safe. Expand-only migration, admin field,
  and the colour name in the search document (needs a reindex). Built 2026-12-28: staff choose it in the
  form of a top-level category ("Automatic, from the name" or one of five colours); menu, home panels,
  department and product pages, search suggestions and the wishlist follow it. The category list is cached
  for an hour; tiles and suggestions read the search document, so they follow after a reindex.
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
  In the mockup the old price is ink at 72 %. Raise it to at least 80 %, which also fixes Sport in dark
  mode.
- **SR-T10 Campaign aisle (SR-D8).** `promotion.slot_item` `home_hero` pictures are wide (at least
  1200 × 375) and carry their own text, so they do not fit a tall aisle. A campaign aisle needs a
  headline, a palette colour and a cutout or a tall picture. Without them the banner goes to the strip
  under the aisles, so old banners keep working. Keep the rules of `49`: at most 60 seconds old, and a
  failed or slow slot request shows the normal aisles.
  **Built 2026-12-28**, review check open. A home hero item in Slots takes an optional palette colour and a
  "panel picture" (at least 600 × 600 px); both or neither. The first item with them is the first, open panel
  while it is on. It stands in for the department of the same colour, so two panels never look like one, else
  for the first panel. A see-through picture stands on the colour, any other photo fills its side. All other
  hero items show their wide picture under the panels. The live campaign page shows the campaign's banner
  picture under its header. Migration `20270201100000_slot_hero_panel` (expand only).
- **SR-T11 Aisle content (SR-D9, SR-D10). Built 2026-12-25**, review check open. A new tab "Home panels" in
  Slots, not a separate screen: slot kind `home_aisle` with a top-level department, a headline (English for
  now, like the other slots) and one to three of its products, or its best sellers. At most five at a time and
  one per department. Best sellers in stock (search order) fill free and sold-out places; cutouts are not put
  first yet. Departments staff did not fill come from the standard five (`home-panels.ts`). Migrations
  `20270131100000` and `20270131100100` (expand only).
- **SR-T12 Wishlist (SR-D11), built 2026-12-25.**
  - *Data:* `identity.wishlist_item`, one row per account and product, at most 200 per account. Rows go
    with the account (foreign key, and `clearBuyerData` when an account is anonymized).
  - *API:* `/wishlist/v1` list, add, remove one, clear all, and `merge` for guest items. At most 60
    changes a minute per buyer.
  - *Guests:* the list is on the device. At sign-in it is merged into the account once; what does not
    fit in the 200 is counted and shown on the page.
  - *Signed in:* the device keeps a copy marked with the account, so hearts are filled at once. It is
    removed at sign-out and when another account signs in.
  - *Price:* the buy box price of the cheapest option in stock, with "From" when options differ.
  - *Products no longer sold* stay in the list as "Removed" until the buyer removes them.
- **SR-T13 Measuring (SR-P15).** Product views, rail clicks and `cart.item_added` are logged already
  (`52`, `53` SD-D13), views only for buyers with suggestions on. Before launch there are no real
  buyers, so a true before/after comparison is only possible with test sessions. Say so in the report.
- **SR-T14 One spacing scale.** The mockup's paddings were set by eye (names on sale tiles sit higher
  than their neighbours). SR1 defines one scale for spacing, type and motion, and tiles align name,
  price and button in rows.
- **SR-T15 Lowest price (SR-P16).** `lowestRecentPriceMinor` in `packages/db` gives the lowest price
  of one offer in 30 days, campaign prices included. Show the line only when the shown price is at or
  below it, the offer has 30 full days of history and the price was higher at some time in those days.
  It belongs to the offer, so it changes when the buyer picks another seller.
- **SR-T16 Quick-pick (SR-P17).** Load variants and offers when the sheet opens, not with the grid,
  and reuse the PDP's option picker. The product name stays a normal link, for search engines and for
  buyers without scripts.
- **SR-T17 Test products (checked 2026-12-25).** The scale seed (`packages/db/prisma/seed/scale/`) can be
  used as it is for the new look: all 408 photo files are cutouts, and a sample of 32 looks clean on
  strong colours. Three points:
  1. 194 of the 214 base products have one picture in two sizes, and the 300 px file is the main photo.
     Large tiles would be blurry. Put the 1000 px file first (SR0).
  2. There is no photo with a background. Add ordinary photos (white, grey, busy) that we may use, or
     SR0 cannot test the photo tile.
  3. The 5,000+ products reuse 214 base products, so each photo comes back about 24 times. Pick
     different products for the aisles and for screenshots.
- **SR-T18 Seller product photos (SR-D12, gap found 2026-12-25). Built 2026-12-25**, review check open
  (`ProposalPhotosService`, `proposal-photos-field.tsx`; tests `05` 8.12 and 8.13). Before, only staff could
  upload product photos, although `05` section 3 says a proposal has images. Scope:
  1. Photo upload in the seller's proposal form, only for the shop's own proposals (members need the
     catalog permission, `53`). The photos pass today's checks and go live with the approved product.
  2. **JPEG copy:** `image-variant-generator.ts` turns transparent parts black in the JPEG files
     (AVIF and WebP keep them). Use white, in `apps/workers` and `apps/api`, and remake the JPEG files
     of existing cutouts.
  3. **Small-photo warning** in the seller and admin forms: a warning, not a block. Proposal: the
     shorter side under 1000 px.
  The seller tile preview (SR-P12) is in this form since 2026-12-28 (`tile-preview.tsx`): the main photo on both
  tile looks with title, price and department colour, the look it will get marked "Your photo". The browser
  uses the same rule as the media worker (`isCutoutPicture` in contracts). It shows only while
  `STOREFRONT_REDESIGN=true` in the seller portal too (outside production also with the `sn_redesign`
  cookie); the three photo tips always show.
- **SR-T19 ZIP code (SR-D13).** Today `pdp-delivery-date.tsx` asks visitors to sign in, and
  `/api/shipping/estimate` uses the saved address and returns days only. Needed: an estimate by ZIP
  code with days and cost from the zones of `50`, with a rate limit; the ZIP code in a cookie; a
  signed-in buyer's default address wins. The cost is shown as an estimate, because it can depend on
  the rest of the cart. Pages stay cached: the ZIP part loads on its own. SR1 header, SR3 PDP, SR5 cart.
  Built 2026-12-25: `GET /shipping/v1/estimate-by-zip`, 30 requests a minute per address. The state is
  worked out from the first three ZIP digits (`stateForZip`), so zones set by state count too.
  Territories and military mail get "we do not deliver". The signed-in buyer's default address wins:
  header, PDP and cart use its ZIP, which is never written to the cookie.
- **SR-T20 Tiles (SR-D14).** The search document needs the colour values (hex) and a second picture;
  one reindex together with SR-T3 and SR-T4. At most five dots, then "+3". The second picture loads
  only on hover or swipe, so the list does not get heavier. Built in SR2.
- **SR-T21 Ratings (SR-D15).** `searchSortBySchema` has no rating sort and the request has no rating
  filter; the document already has the rating. Products with few reviews must not win the sort, so it
  needs a minimum count or a weighted rating. Review photos open one by one today
  (`pdp-reviews-section.tsx`); the viewer gets next, previous and swipe across all reviews. SR2, SR3.
  Built 2026-12-25. **Rollout step:** "Top rated" answers 503 until the search index knows
  `weightedRating`. Restart the search indexer (it updates the index settings), then run
  `pnpm --filter @shopnetic/search-indexer reindex`, before or together with the new API.
- **SR-T22 Size help (SR-D16).** Built 2026-12-28 (batch SRS), review check open. Staff edit the tables under
  Catalog > Size tables (`/catalog/size-tables`, permission `ATTRIBUTE_MANAGE`): one live table per category,
  and one per category and brand. A product takes the nearest table going up from its category; the
  brand's own table shows first, the general one below it. A table has one unit (inches or centimetres),
  the other is worked out; only columns marked "Measurement" are converted. Archive with undo, restore,
  audit log. Merging a brand moves its tables along, except where the target brand has its own for that
  category. The fit vote is an optional review field, asked and kept only with a size table, and shown from
  five published votes. No tables are created by the migration: until staff add one, no product shows a guide.
  Migration `20270201110000_size_tables`.
- **SR-T23 Wallet payments (SR-D17).** An order places one manual card hold per shop. The test: can
  one Apple Pay or Google Pay approval cover several holds, partial capture, and a refund, with one
  shop and with three? Also needs HTTPS and a registered domain. Stripe test mode, no storefront code.
  Result and size of the work go to the owner.
- **SR-T29 Small photos on tiles. Built 2026-12-28.** The search data and the campaign products carry
  `primaryImageSrcSet` (search also `secondaryImageSrcSet`): the 320, 480 and 800 px WebP copies made at upload. Tiles,
  home panels and the department header let the browser choose; a missing copy falls back to the full file, then to the
  placeholder. Phones no longer download the department header's photos (hidden there) or the second photo (hover only).
  Photos without copies, such as the demo photos, still load in full.
- **SR-T28 Background removal (SR9). Built 2026-12-28**, checked on review the same day. Model: BiRefNet, full version (MIT), fetched
  once per server by `media:background-model` with a fixed checksum, not in git. The queue `image-background` (`31`)
  does one photo at a time in a separate program without any of our keys; it stops after a quiet minute. It starts
  only with 10 GB of free memory, otherwise it tries again up to four times (1, 2, 4 and 8 minutes later).
  On its own it only touches the photo on the product's tile, and only when that photo has a background: products on
  white already look right, and other gallery photos often need their surroundings. Staff can ask for any photo.
  `media_asset.file_key` is always the picture buyers see; the upload is kept in `original_file_key`, the cutout in
  `cutout_file_key`, and `background_state` says waiting, removed, original (a person chose it) or failed. A cutout
  with less than 8 % or more than 92 % product is not used. A bite taken out by a hand is not noticed, so the seller
  compares both photos in the proposals list until staff decided, and staff in the media window at any time.
  Switches: `BACKGROUND_MODEL_PATH` (workers), `PHOTO_BACKGROUND_REMOVAL` (API and seller portal).
- **SR-T24 Clothes on a person.** Baymard advises to show clothing on a person, not only as a cutout.
  The photo tile (SR-P2) must look as good as the cutout tile for Style; SR0 checks it.
- **SR-T25 Departments menu (SR-D19).** Built from the real category tree, never from a fixed list, with
  all links in the HTML (SR-T7). It opens on click, and on mouse rest; Escape and a click outside close
  it. The row stays visible while it has keyboard focus. Product counts come from the search facets,
  cached for five minutes and limited to 2 s; without them the menu shows no counts. The row's
  departments are `NAV_CATEGORY_SLUGS` until the admin screen of SR-T11; all others are under "More
  departments". "Flash sale" shows only while one runs. A new department shows within an hour (category
  cache). Suggested products carry `categoryPath` for their colour. Built 2026-12-25 (SRR-1).
- **SR-T27 Keep in the top bar.** The mockup's top bar leaves out the notification bell, the wishlist
  link with its count (SR-D11) and the "Deliver to" ZIP code (SR-D13). The app has all three: SRR-1
  keeps them, and the ZIP code must also be reachable on phones (from the ☰ menu).
- **SR-T26 Reuse.** `MobileNav`, `FacetPanel`, `ListingGridStream`, `SearchTracker`, `CategoryBanner`,
  `SurfaceRails` and `ProductRail` exist and work; restyle them, do not write new ones. The mockup's
  4.5 and 4.2 star filters are sample values: the store has "4 stars and up" (SR-T21).

## 9. Batches (draft)

| Batch | Contents | Done when |
| --- | --- | --- |
| **SRU** Seller photos | Photo upload in the seller's proposal form, JPEG fix, small-photo warning (SR-T18). Comes before SR0 | A seller's proposal with photos is approved by staff and shows on the PDP; wrong type, too large and offline checked |
| **SR0** Proof | Seed: large photo first, ordinary photos added (SR-T17); photo tile and PDP with ordinary photos in the mockup; hard cases (white item, red on orange, long title, no photo); speed measured on today's store; Apple Pay test (SR-T23) | Owner says the look holds with real photos. **If not, stop here.** |
| **SR1** Foundations | Tokens (teal links, ink buttons), one spacing, type and motion scale (SR-T14), font, today's logo, department colour (SR-T3), buttons, price, both tiles, header, footer, search panel, the switch (SR-P8) | Admin and seller screenshots unchanged |
| **SR2** Home and lists | Aisles, admin screen for them, campaign aisle (SR-T10, SR-T11), "All departments", filter design round, sale strip, tile grid, department, search, brand and shop pages, quick-add (SR-T4) | Filters, slots and rails all still there |
| **SRR** Bring back (SR-D19) | **SRR-1** menus and search picker, **SRR-2** category and search, **SRR-3** home, product page and footer; margins of SR-D18 in each. Then compare cart, checkout and account | All 15 points of section 7 checked on review, tests A11 to A19 and E9 pass |
| **SRL** Second bring back (L1 to L23) | **SRL-1** product page, **SRL-2** tiles, **SRL-3** campaign and home, **SRL-4** search, cart button and phone menu, **SRL-5** titles and texts, **SRL-6** photos and movement. One commit each | Tests A52 to A66, C7 and E14 to E16 pass on review, on desktop and phone |
| **SR3** Product page | Stage, zoom, options, seller choice, trust block (SR-P13), bought together, reviews, Q&A, sticky buy bar | Every product type in section 7 checked |
| **SR4** Wishlist | Data, API, heart on tiles and PDP, wishlist page (SR-D11, SR-T12) | SR-Q9 and SR-Q10 answered; group D passes |
| **SRS** Size help | Size tables with admin screen, fit question in reviews, both on the PDP (SR-T22). After SR3 | A size table and a fit result show on a shoe and a shirt, nothing on a lamp |
| **SR5** Cart and checkout | Drawer, cart by parcel, checkout, confirmation | Full test purchase per payment type |
| **SR6** Campaigns | Flash sale and event pages, countdown, reminders | Before, during, after and sold out checked |
| **SR7** Account and the rest | Orders, returns, messages, wallet, points, downloads, sign-in, empty and error pages, emails, link previews, icon (SR-P14), seller tile preview (SR-P12) | No page left in the old look |
| **SRM** Pale tint and small comforts | SR-D20 (tint, equal tiles, "On sale" filter, quick price buttons) and M1 to M13. **SRM-1** tile, tint and filters, **SRM-2** search and header, **SRM-3** cart and messages, **SRM-4** home and movement | Before/after pictures with the same products shown to the owner; tests A71 to A83, C8 and E24 pass; nothing from section 7 is gone |
| **SR8** Switch over | Speed, screen reader, Firefox and Safari pass, then remove the old look and the switch | Section 10 passes on review |
| **SR9** Background removal | Automatic removal at upload (SR-D5), preview for the seller, keep the original, seller can refuse | Trial on real photos accepted by the owner; bad cutouts fall back to the photo tile |

SR1 to SR7 and SRS must be finished before the switch is turned on for buyers. SR9 does not hold up launch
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
| A7 | Start a campaign with an aisle picture, then let it end | It becomes the first open aisle; the department returns within a minute |
| A8 | Campaign banner with only a wide picture; three banners at once | Shown as a strip under the aisles, nothing stretched |
| A9 | Staff change an aisle's headline and products; then one product sells out | Home shows the change; a best seller takes the sold-out place |
| A10 | "All departments" with more than five departments | Full list, each name and colour right |
| A11 | Open "All departments" by click, mouse rest and keyboard; close with Escape and a click outside | All real departments and subcategories; focus returns to the button |
| A12 | Staff add a department and a subcategory | Both show in the menu, the phone menu and on home |
| A13 | Scroll down, then a little up | Department row hides, then returns; filters are never covered |
| A14 | Phone: open the menu, open a department, pick a subcategory | Right page opens, the menu is closed |
| A15 | Search "apple" with Tech picked | Results only from Tech; the picker's choice shows in the filters |
| A16 | Category: tick a brand, in stock and a price; go back; clear all | Counts, chips and list match; the web address keeps the filters |
| A17 | Search with no result | Message and "Popular right now" |
| A18 | Product: open the full-size viewer, arrow keys, Escape | Right picture each time; focus returns to the page |
| A19 | Top bar with the new menus, signed in and as a guest, 1440 and 390 | Bell (signed in), wishlist count and ZIP code are all there and work |
| A20 | Category and "4 stars and up", then load more products | Every added product is from that category and has 4 stars or more |
| A21 | Shop page of a shop that is not the cheapest seller | That shop's own price on the tile, no plus button |
| A22 | Home: staff row from Slots, Trending, Top deals, New arrivals | Each with its title; "View all" opens the right list; a staff product is not repeated below |
| A23 | Footer: every link, "Back to top" | Each opens a real page; the page scrolls to the top |
| A24 | Cart, checkout, account, orders, points, wallet, messages, notifications, sign-in at 390 and 1440, light and dark | Ink pill buttons, teal links, boxes with a visible edge, one page title, no sideways scroll |
| A25 | Order with one delivered item on a 360 px phone | Price, "Buy again" and "Write a Product Review" all on the screen; the order number stays on one line |
| A26 | Cart, slide-over cart, checkout, confirmation, order page and order list with products of three departments | Each picture on its department's colour, the name written above the title; the list uses the department with most items |
| A27 | Live flash sale with products of three departments, on home and on its own page; one deal sold out; products slow, then failing | Each tile in its department's colour with name, discount and claimed bar; the sold-out deal says so; tile skeletons, then "We couldn't load this campaign" with Try again |
| A28 | Product page as a visitor with a ZIP code, without one, and signed in with an address | Rows for delivery, seller, condition, returns and payment next to the buy button; the day follows the ZIP or the address; without either, a link to sign in |
| A29 | Browser tab, phone home screen, and a shared link of home, a department, a product, a shop without a logo | The bag icon; the preview shows the page's picture, or the shop's own when it has none |
| A30 | Admin Slots > Home panels: add a department with a chosen product and one with best sellers, change the order; then home at 390 and 1366 | Staff panels first in that order with headline, colour, link and three pictures; standard departments fill up to five; a second panel for the same department is refused and names the first |
| A31 | Tall tile with a price of $1,199.00 or more, 1440 px wide | Price and plus button never overlap; title ends after two lines |
| A32 | "Instant download" product on a 390 px phone | The label does not run under the heart |
| A33 | Product photo with its own background, also inside a white frame | Photo fills the top of the tile in its real colours; on the product page it is a card with round corners |
| A34 | Home panels and tiles | The department's real name, and only products of that department on its panel |
| A35 | Slots → Home hero: choose a panel colour and upload a see-through picture; open home at 1440 and 390 | First, open panel in that colour with the picture on it, title, "Featured event" and "Shop the event"; the department of that colour is gone |
| A36 | The same with an ordinary photo | The photo fills the right side (phones: the lower half), text stays on the colour |
| A37 | A colour without a picture, or a picture without a colour; a picture under 600 × 600 px | The form marks the missing or wrong field and saves nothing |
| A38 | Two hero items, only the second with a colour and picture | The second is the panel, the first a wide picture under the panels |
| A39 | End the item with "End now" | Within a minute the department is back in its place |
| A40 | Cart with items, empty cart, order confirmation and Orders, each with a suggestion row | Colour tiles; the plus button adds, and on the cart page the new line shows at once; no sideways scroll at 390 |
| A40 | Live campaign with a banner picture | The picture shows under the page header; without one the products follow directly |
| A41 | Catalog > Size tables: new table for Fashion from "Clothing", save; open a shirt and a lamp | "Size guide" next to the shirt's size buttons with that table; nothing on the lamp |
| A42 | Add a second table for the same category with a brand; open that brand's shirt and another brand's | Brand's table first, the general one below; the other shirt shows only the general one |
| A43 | In the guide switch between inches and centimetres | Measurements change, sizes such as EU 42 do not; an empty cell shows a dash |
| A44 | Save a second table for the same category and brand; a cell with "wide"; a column without a name | Refused with a clear message, the wrong cell is marked, nothing is lost |
| A45 | Two staff edit the same table; archive one and press Undo; restore an archived one whose place is taken | The second save is refused and the list refreshes; it is back; restore is refused with the reason |
| A46 | Review a bought shirt, from the product page and from the order; then a lamp | "How does it fit?" with three answers, optional, a second press takes it back; not asked for the lamp |
| A47 | Four reviews with a fit answer, then a fifth | Nothing at four; at five the product page shows, for example, "Runs small (3 of 5 buyers)" |
| A48 | Size tables slow, failing, offline | Skeleton, then a message with Try again; Save shows a spinner and sends once |
| A49 | Categories: edit a top-level category, choose another department colour; open a sub-category | Menu, home panel, department and product pages take the colour (within an hour, tiles after a reindex); a sub-category has no such field |
| A50 | Seller, Proposals > Propose new product: add a main photo on white, then one with its own background; choose a category, type title and price | Both tile looks with that title, price and department colour; the right one says "Your photo"; a new main photo is checked again |
| A51 | The same with the redesign switched off | No tile preview; the three photo tips are there |
| A52 | Phone, product page: scroll past the buy box | One bar, with "Add to cart"; it adds the chosen variant. Desktop: one bar with "Buy options" |
| A53 | Product with five photos and a video: swipe on touch, arrows with a mouse, arrow keys, hover over a small photo | Next picture each time, "2 / 5" follows, no accidental full-size viewer after a swipe |
| A54 | Tile of a product nobody sells | "Unavailable", never $0.00 |
| A55 | Tile with ratings and three sellers; one seller; none | Rating and "3 offers from $25"; seller name; no empty jump in the row |
| A56 | Press the brand on a tile, a campaign tile and a row; then the rest of the tile | Brand page; product page |
| A57 | Digital product on sale, and one out of stock | Both badges, not over the heart, at 390 px too |
| A58 | Product whose deal is sold out | "Deal sold out" and the normal price |
| A59 | Live campaign that ends while the page is open | "Ended", then the page refreshes to the ended view |
| A60 | Home: panel and wide picture of a live and of a scheduled campaign | "Ends in" and "Starts in" |
| A61 | Home: "Shop by department" with a department without a picture | Letter mark; up to four subcategories as links below, empty ones left out |
| A62 | Row arrows at the first and last tile | Switched off there |
| A63 | Search "shirt", then open the search again | The words are in the header field; the search starts from them |
| A64 | Recent searches: remove one with x, one with Delete | Only that one goes, also after a reload |
| A65 | Cart with 120 pieces | "99+" on the button, the real number in the cart |
| A66 | Confirmation and shop page | One main title; shop name and text once |
| A67 | Place an order, read the email | Green top "Order placed, thank you!", photos, prices, address, totals, "View your order" opens the order |
| A68 | The parcel is picked up, then delivered | Blue "It’s on its way" with three of four steps done, then green with all four |
| A69 | Sign up, seller warning, refund, new order for the seller | Yellow, orange, green and blue tops; one clear button; the text part says the same |
| A70 | Read an email on a phone and in dark mode | Nothing runs off the side; dark background, readable text |
| A71 | Department, search, brand and shop page, light and dark | White (dark) card, photo on a pale tint, all tiles of a row equally high; steel looks like steel |
| A72 | "On sale" filter, alone and with a brand | Only products on sale; count, chip and address agree; removing the chip brings all back |
| A73 | Quick price button, then own min and max | Button fills both boxes; own numbers switch the button off |
| A74 | Cart below and above the free-shipping limit; without ZIP code; zone without a limit | Amount matches the checkout; "Free shipping" when reached; otherwise no bar |
| A75 | Search for part of a brand name | Up to 3 brands above products; arrow keys and Enter open them |
| A76 | Product with 3 in stock, one with many, a digital one | "Only 3 left" on the first only, same as on its page |
| A77 | Slow next page and quick next page | Line at the top only for the slow one |
| A78 | Scroll down and up on desktop | Header lower, then full again; page does not jump; anchors are not hidden |
| A79 | Home with popular brands | Row stands still; a brand opens its page |
| A80 | Long list: "back to top", also on a phone product page | Shows after two screens, covers no button |
| A81 | Swipe the cart drawer and menu on a phone | Closes; a sideways scroll inside does not close it |
| A82 | Remove an item, hold the pointer on the message | Bar and message both wait; Undo works |
| A83 | Home with good shops; with fewer than three that fit | Real rating, products in stock, link opens the shop; otherwise the row is not there |

### Group B: Buying

| # | Test | Expected |
| --- | --- | --- |
| B1 | Add from a tile, one variant | Count goes up, picture flies to the cart |
| B2 | Add from a tile, several variants | PDP opens, nothing is added; with SR-P17: the sheet opens, nothing is added until an option is chosen, closing it keeps the scroll position |
| B3 | PDP: pick another seller | Price, delivery and cart line follow that seller |
| B4 | PDP: add without choosing a size | Clear message, nothing is added |
| B5 | Cart with three shops | Three parcels, each with its own delivery date |
| B6 | Buy as guest and as buyer with coupon, points and saved card | Order placed; totals match the old look |
| B7 | "Lowest price in 30 days" (SR-P16): price just dropped; never changed; offer 10 days old; other seller picked | Shown only in the first case, and follows the picked seller |

| B8 | Visitor types a ZIP code, then an unknown one, then signs in with a saved address (SR-D13) | Date and cost on PDP and cart; clear message; the address wins |
| B9 | Tile with one, five and eight colours; second photo on mouse and touch | Dots right, "+3" for the rest, no jump |
| B10 | Filter "4 stars and up", sort by rating | Only 4.0 or more; one 5-star review does not beat many good ones |
| B11 | Open a review photo and go through all | Every buyer photo in one viewer, keyboard and swipe work |
| B12 | Size guide on a shoe; product with 4 and with 5 fit votes | Table opens next to the sizes; the fit result shows only from 5 votes |
| B13 | Seller sends a proposal with a photo on a busy background, "Remove the background" ticked | List says "Removing the photo background…", then "Photo background removed" without a reload |
| B14 | Seller opens "Compare photos" and takes the own photo, then the other one again | Both shown on a colour, the one in use is marked, the list picture follows |
| B15 | Seller unticks "Remove the background" | The photo stays as uploaded |
| B16 | Staff: media window of a product with a photo on a busy background | "Remove background", "Use original photo" and "Use without background" work; other photos are not touched on their own |
| B17 | Storefront tile and product page after the removal | The product stands on the department colour |

### Group C: Accessibility and speed

| # | Test | Expected |
| --- | --- | --- |
| C1 | Keyboard only, home to order placed | Focus always visible, no trap |
| C2 | Screen reader on aisles, tile, seller choice, countdown | Names and prices read once; countdown not read every second |
| C3 | RM on | No movement, everything still works |
| C4 | Text contrast on every aisle colour, light and dark | 4.5 or more |
| C5 | Lighthouse mobile: home, department, PDP | LCP 2.5 s or less, CLS 0.1 or less, JS not above the SR0 baseline |
| C6 | Firefox and Safari, home to checkout | Same as Chrome |
| C7 | JavaScript off: header search and cart. Screen reader on: add to cart, type in the search, a tile with ratings | Both open their page; count, number of results and rating are spoken |
| C8 | Device set to less movement: M5, M6, M9, M10, M11 | No movement, everything still works |

### Group D: Wishlist (exact rows after SR-Q9 and SR-Q10)

| # | Test | Expected |
| --- | --- | --- |
| D1 | Press the heart on a tile and on the PDP | Saved in both places, count right, second press removes it |
| D2 | Wishlist page with a sold-out and a removed product | Clear label, no broken row |
| D3 | Add to cart from the wishlist | Same rules as a tile (B1, B2) |
| D4 | Save two products as a guest, then sign in to an account that has one | All three in the account, none lost |
| D5 | Sign in on a second browser | Hearts and header count are filled without opening the wishlist page |
| D6 | Sign out, then sign in with another account | The first account's list is not shown at any time |
| D7 | "Clear all" with more than 60 products | List is empty, also after a reload |

### Group E: Loading, error and network resiliency (always last)

| # | Test | Expected |
| --- | --- | --- |
| E1 | API delay 3 s on lists and PDP | Skeleton in the tile shape and aisle colour, no jump |
| E2 | Double-click add and pay | One item, one order |
| E3 | API error 500 on home, list and PDP | Message with "Try again", no blank page |
| E4 | Offline, then add from a tile | Offline message, count goes back |
| E5 | Product picture fails to load | Placeholder on the colour, name and price still shown |
| E6 | Offline or error 500, then press the heart | Message, heart goes back |
| E7 | Slot or aisle request fails or takes over 2 s | Normal aisles, no gap at the top |
| E8 | Error 500 or offline on the wishlist page | Message with "Try again", never "Your wishlist is empty" |
| E9 | Error 500 or offline while more products load on scroll | Products stay, message with "Try again" |
| E10 | Slow search (3 s), then change a filter on a category page | Title stays, loading blocks at once, no old products |
| E11 | The home rows request fails | Departments, a grid of catalog products and the seller section still show |
| E12 | A product picture is broken before the page's code has loaded | Placeholder on tiles and on the product page, no "View full size" |
| E13 | Admin Home panels: slow (2.5 s), 500 and offline while saving; storefront home with the API down | Old rows leave at once, Save locks, 500 and offline each say so and keep the text; home still shows the five standard panels |
| E14 | Product page: photo loads slowly (3 s) or fails while swiping | Preview or placeholder, next photo still reachable, no jump |
| E15 | Phone bar: "Add to cart" slow, 500 and offline; pressed twice | Spinner, one item only; message, and the count goes back |
| E16 | Campaign reaches zero while offline or with the API down | "Ended" stays, no error page |
| E17 | Any email while the database cannot give the pictures | The email is sent without pictures, never not at all |
| E18 | A name or note with `<b>` or a script in an email | Shown as typed, nothing runs |
| E19 | Background removal: workers stopped, or too little memory | The original stays on sale, the state says it is waiting; done later by itself |
| E20 | Background removal: a scene where the product cannot be found | "We could not remove the background cleanly", the original stays |
| E21 | "Use this photo" while offline, on a server error, or after staff decided | Each has its own message, nothing changes |
| E22 | A small copy of a tile photo is missing | The full photo shows; if that is missing too, the placeholder |
| E23 | Admin: change a department's colour or name; wait a minute; open search and a list with its products | Tiles show the new colour and name without a full reindex |
| E24 | Free-shipping bar and brand row: slow, 500, offline | They stay away; cart, search and home work as before |

## 11. Next step

SRR-1 to SRR-3 wait for their review check. SR5a (cart, checkout and account in the new style) is built too. SR5b (department colours on cart, checkout and order lines) is built. SRU (seller photos) is built. SR-T11 (home panels filled by staff) is built.

SR-T10 (campaign panel with its own colour and picture) is built. SRS (size tables and fit votes)
is built. The staff field for a department's colour (SR-T3) is built. SR-P12 (seller tile preview) is built. HTML emails (SR-P14) are built from the approved mockup; review check and real mail programs open. SR9 (background removal) is built. Need the owner: SR-T23, SR8.

Batch SRL (L1 to L23 in section 7) is built and checked on review in Chrome.

## 12. Change log

- 2026-12-25 — Draft written from the mockup and the talk with the owner. Mockup saved in
  `plan/54-storefront-redesign/mockup/`. No status counts changed.
- 2026-12-25 — Owner answered SR-Q1 to SR-Q6: SR-D3 to SR-D7 added, SR-P2 accepted, a background
  removal batch and SR-Q7, SR-Q8 added.
- 2026-12-25 — Owner decisions SR-D8 to SR-D11 (campaign aisle, staff-filled aisles, five plus link,
  wishlist), proposals SR-P11 to SR-P15, SR-T10 to SR-T14, SR-Q9 and SR-Q10. Wishlist became SR4 and
  the later batches moved up by one (background removal is now SR9).
- 2026-12-25 — Ten ideas from Gemini checked: SR-P16 to SR-P19 proposed (SR-T15, SR-T16, B2, B7), four
  kept for after launch, three turned down with the reason (section 5).
- 2026-12-25 — Scale seed photos checked for the new look (owner asked): SR-T17 added, SR0 starts with the
  two seed changes.
- 2026-12-25 — Owner OK for seller photo upload before the redesign: SR-D12, SR-T18 and batch SRU added.
- 2026-12-25 — Plan checked against outside research; owner decisions SR-D13 to SR-D17 (ZIP code for
  visitors, tiles, ratings, size help, wallet test), SR-T19 to SR-T24, batch SRS, tests B8 to B12.
- 2026-12-25 — Owner approved all proposals (SR-P1, SR-P3–SR-P19). Completed SR0 proof matrix + WCAG AA
  contrast verification (`old@0.82` passes across all 5 aisles in light & dark, Sport dark 4.99:1),
  reordered 194/214 scale seed items to place largest photo first (`SR-T17`), fixed JPEG alpha flattening
  to white in both `apps/api` and `apps/workers` (`SR-T18`), and implemented SR1–SR6 behind the
  `STOREFRONT_REDESIGN` feature switch (`sn_redesign` dev cookie override): scoped `aisles.css`, local
  `Archivo` variable font, header/ZIP/search/cart-drawer/theme toggle, 5 interactive aisles, flash sale
  night strip + live countdown, edge-to-edge quilt listings with `4★ & up` chip, PDP colour stage/zoom +
  size guide, guest wishlist, campaign landing header, and cart intro. Admin/Seller untouched.
- 2026-12-25 — Second pass completed (all unstaged): clean non-fixture home aisle/flash-sale padding
  (`home-1440-v4.png`), `/departments` directory (`SR-D10`), sticky PDP bottom buy dock, unified review
  photo lightbox with Prev/Next & keyboard arrows (`SR-D15`, `SR-T21`), public ZIP estimate API
  (`GET /shipping/v1/estimate-by-zip`, rate-limited) + BFF proxy + live `AislePdpZipNote` (`SR-T19`),
  on-demand `AisleQuickPickSheet` (`SR-P17`, `SR-T16`), redesigned Brands/Shop/Checkout/Order
  Confirmation headers, and unit tests for `AisleSizeGuide` and `AisleWishlistHeart`.
- 2026-12-25 — Third pass completed (unstaged, zero commits): expand-only Prisma migration
  `20270130100000_storefront_redesign_foundations` applied (`category.color_token`,
  `media_asset.is_cutout`, `product_review.fit_vote`, `identity.wishlist_item`, `catalog.size_chart`),
  updated contracts (`search.ts`, `catalog.ts`, `wishlist.ts`), search-indexer (`secondaryImageUrl`,
  `swatchHexes`, `variantCount`, `categoryColorToken`, `ratingCount`), API search (`minRating`,
  `rating_desc`), API `WishlistModule` + storefront `/api/wishlist` BFF, `HomePersonalRails` on home,
  `AisleCartZipBanner` on cart, server-side listing filters/brand facets/top-rated sort, and `AisleSafeImage`
  broken-image fallback (`E5`).
- 2026-12-25 — Third check fixes: rating filter reaches the API and stays on across pages, sorting and
  brands (SR-T21); wishlist merge at sign-in, removal at sign-out, load errors, "Clear all" in one
  request, "From" price (SR-T12); rate limits on wishlist and ZIP estimate switched on; ZIP estimate finds
  the state from the ZIP code (SR-T19); names for the cart, quick-pick and size guide dialogs.
  Tests D4 to D7 and E8 added.
- 2026-12-25 — Owner saw that the redesign dropped good parts of the old look, departments and categories
  first. Both looks compared, 15 points found (section 7). Mockup updated with 14 of them (point 13
  cannot be seen); owner chose margins B. SR-D18, SR-D19, SR-T25 to SR-T27, batch SRR, tests A11 to
  A19 and E9 added. No app code changed.
- 2026-12-25 — SRR-1 built (points 1 to 3 of section 7): departments menu, phone menu with ZIP code and theme,
  search with department picker. Also fixed: header greeting was white on white, the filter bar sat
  partly under the header on phones, the two theme controls could disagree. Review check open.
- 2026-12-25 — SRR-2 built (points 4, 5, 10 to 13 of section 7) on category, search, brand and shop pages, with
  margins B. The new look now uses the shared `ListingResults`; its own `AisleListingView` is removed.
  Kept from the old look: "Load more products" is a button first, then pages 3 and 4 load on scroll; the phone
  filters open from the bottom (the mockup had them from the left); a tile on a shop page shows that shop's
  price, and the plus button only when the shop is the only seller. Also fixed, in both looks: loading more
  products forgot the category of the page and the rating filter. Tests A20, A21 and E10 added. Review check open.
- 2026-12-25 — SRR-3 built (points 6 to 9, 14, 15 of section 7), so all 15 points are in code. Home: "Shop by
  department" from the real categories, staff rows with their title and link, Trending as a grid, Top deals and New
  arrivals as rows, "Sell on Shopnetic". Product page: the full-size viewer shared with the old look, "Product
  details", suggestion rows as tiles. Footer: all links from the old look plus departments and account. Not as
  in the mockup: the viewer has a counter and arrows but no small pictures, on the page colour. Also fixed: a
  picture that broke before the page's code ran never got its placeholder. The five home panels stay fixed
  in code until SR-T11. Tests A22, A23, E11 and E12 added. Review check open.
- 2026-12-25 — SR5a built: cart, checkout and every account page get the new style from the shared
  `@shopnetic/ui` tokens in `aisles.css`, not page by page. Two new optional tokens in `@shopnetic/ui`,
  `--button-radius` and `--switch-off`; without them admin, seller and the old look stay the same. Cart:
  one title, "Coming in 2 parcels, one from each shop.", summary on mist. Texts of the cart, the ZIP line
  and the slide-over cart moved to messages. Fixed in both looks: item buttons ran off a phone screen
  on the order page. Tests A24 and A25 added. Review check open.
- 2026-12-25 — SR5b built (SR-P3, SR-P4, SR-P18): cart, checkout and order lines carry `department` (slug, name,
  colour), the order list `departments`, read in one query (`loadProductDepartments`). A line without one
  gets the grey box. The wishlist API sent only the subcategory, so its colours could be wrong; it now
  sends the department first. Saved-for-later and sold-out lines stay grey. Test A26 added. Review check open.
- 2026-12-25 — Fixed English texts of the redesign moved to messages (`catalog.redesign`, `catalog.home.panels`).
  The plus button and the quick-pick sheet now say when the visitor is offline, the ZIP field has a
  name and its error is announced.
- 2026-12-25 — Size guide fix: the table is chosen from whole words of the category (`sizeKindOf`). Before,
  "laptops" matched "top" and laptops, watches and bags offered a clothing table (test B12).
- 2026-12-25 — Campaign tiles: `AisleCampaignTile` on the flash row of home (all were kitchen yellow) and on the
  live campaign page (old cards until now); the API sends `department` per product. Scheduled, ended and
  failed campaign pages got a `<main>`. Test A27 added.
- 2026-12-25 — Delivery ZIP: a signed-in buyer's default address wins over the ZIP on the device (SR-T19). No
  shipping estimate on digital products or in an all-digital cart.
- 2026-12-25 — "Lowest price in 30 days" next to the product price (SR-P16, SR-T15): `offersAtLowestRecentPrice` in
  `packages/db`, sent per offer as `lowestIn30Days`. Buyers cannot pick another seller on the product page,
  so the line belongs to the offer that wins the buy box. Test B7.
- 2026-12-25 — Trust block (SR-P13): the buy box gives visitors with a ZIP code the delivery day (before, they
  had to sign in) and says where card details go. The heart next to the product title has its full 40 px
  again and is visible in dark mode. Test A28 added.
- 2026-12-25 — SR-P14, first part: browser and phone icons (today's logo, there were none), link previews with a
  picture on every shared page (`linkPreview`, default `public/og/shopnetic.png`), and an error page inside the
  header and footer for messages and returns. `global-error.tsx` and the outer `not-found.tsx` cannot read
  the switch: they change with SR8. Test A29 added.
- 2026-12-25 — SRU built (SR-T18): sellers add up to 8 photos to a proposal, order them, and change them when they
  resubmit. New files must be the shop's own uploads and real pictures; a proposal with photos is a draft until
  all photos are on it, then goes to review. Small-photo warning (shorter side under 1000 px) in the seller form and in
  the admin gallery, single and bulk upload; admin uploads now store the photo's size. Review check open.
- 2026-12-25 — SR-T11 built: staff fill the five home panels in Slots > Home panels; `aisles` in
  `GET /slots/home`. A panel without products no longer takes those of another department first, and a broken
  picture on a panel shows the placeholder. Tests A30 and E13 added. Review check open.
- 2026-12-28 — Review check of the redesign pages, five points fixed: long price under the plus button and
  a cut third title line on the tall tile; the label under the heart on phones; photos with their own
  background now use the photo tile (SR-P2); real department names on tiles, panels and the product page
  (SR-P4); a home panel only shows products of its own department. The media worker fills
  `media_asset.is_cutout`; older pictures need `pnpm --filter @shopnetic/workers media:backfill-cutout`,
  then a search reindex. Tests A31 to A34 added.
- 2026-12-28 — SR-T10 built: campaign panel on home with its own colour and picture, other hero items as wide
  pictures under the panels, banner picture on the live campaign page. Tests A35 to A40 added. Found on the way:
  staff have no field yet for the colour of a department (planned in SR-T3).
- 2026-12-28 — SRS built: size tables edited by staff, brand's own table first, inches and centimetres; fit
  question in the review form and the result on the product page. The tables fixed in the code are gone; their
  numbers are the "Clothing" and "Shoes" starting points in the staff form. Tests A41 to A48 added.
- 2026-12-28 — SR-T3 finished: staff field for a department's colour, and every page follows the stored colour
  (before, only tiles and staff-made panels did). Test A49 added.
- 2026-12-28 — SR-P12 built: sellers see their main photo on both tile looks before sending a proposal, with three
  photo tips. When the switch is turned on, set `STOREFRONT_REDESIGN=true` in the seller portal as well.
  Tests A50 and A51 added.
- 2026-12-28 — Checked on review in Chrome: size tables in admin (A41, A42, the duplicate and wrong cell of A44, archive
  and undo), fit question and result (A47, the shirt of A46), department colour (A49), campaign panel (A35, A37, A39),
  signed-in pages, wishlist and dark mode; axe finds nothing on 8 screens. Fixed: wrong fields were not red in several
  forms, size grid too wide, review, report and dispute forms without side padding, a stray "0" behind each review's
  stars, 500 for a malformed product id. Open: demo photos are web addresses, so `media:backfill-cutout` skips them;
  Firefox, Safari and speed.
- 2026-12-28 — Second round on review: the five fixes above pass on desktop and phone; seller tile follows the category
  (mouse and keyboard); wishlist, options sheet and "load more" checked with slow, failing and offline requests. Fixed:
  the options sheet had no offline message of its own. Speed is still open: it needs a production build.
- 2026-12-28 — Second comparison with the original storefront: 23 points in section 7, batch SRL (SRL-1 to SRL-6),
  SR-Q11 and SR-Q12, tests A52 to A66, C7 and E14 to E16.
- 2026-12-28 — SRL-1 to SRL-6 built. Found on the way and fixed: the confirmation page said "thank you" for an order
  that does not exist or fails to load; the letter mark cut an emoji in half, which made home load twice. Tried in
  Chrome on desktop and phone with a local copy, with slow, failing and offline requests. Review check open.
- 2026-12-28 — SRL checked on review in Chrome, desktop and phone. Accessibility scan (axe, light and dark) found one
  fault: a one-line tile title was a 17 px target because the brand link sat too close. Fixed; the scan of the same
  pages is then empty. The campaign clock at zero and the slow and failing add to cart were tried on a local copy only.
- 2026-12-28 — Speed measured on the production build (phone size, slow 4G, 4x slower processor, 5 loads, main content
  shown): home old 1.2 s, new 1.4 s; product 1.0 s both; department old 3.0 s, new 3.2 s (target 2.5 s, C5 still open
  there). Found and fixed: a department without best sellers kept room for that row and then closed it, so the products
  jumped (layout shift 0.255). The page now waits up to 0.3 s for the answer before it draws the placeholder.
- 2026-12-28 — SR-P14 emails: every email now also has an HTML part in the look of the redesign (owner approved the
  mockup). It is made in `apps/workers/src/mail/` from the plain text, at the two places that send mail, so templates
  stay plain text, also the ones staff edit. `email-look.ts` picks the colour by event key: green good news, blue on
  the move, yellow a small task, orange act now, grey cancelled. Order emails look up pictures and prices when they are
  sent; if that fails the email goes without them. The logo is `apps/storefront/public/email/logo.png`. Not behind the
  redesign switch. Open: Gmail and Outlook with a real address; Outlook on Windows shows square corners. Uploaded photos
  go out as their small JPEG copy, because several mail programs cannot show WebP.
- 2026-12-28 — SR9 trial, outside the project: BiRefNet (MIT licence) small and full on 20 photos, on a normal
  processor. One photo with 4 threads: small 7 s and 6.8 GB memory at the peak, full 14 s and 8.2 GB. Full had cleaner
  edges on a cable, a phone, a laptop and a person. Both cut a piece out of the product when a hand holds it, and both
  cut the wrong thing in one busy scene. RMBG-2.0 is out: its free version is not for commercial use. The owner chose
  the full version.
- 2026-12-28 — SR9 background removal built with the full version (SR-T28), off until the server has the model.
- 2026-12-28 — SR9 checked on review: B13 to B17 and E19 to E21 pass (E20 by automated test and the trial only).
  Fixed after it: a wrong model path is named in the worker's log; the blurred stand-in of a photo no longer differs
  between server and browser and is not shown behind a cutout.
- 2026-12-28 — SR-T29 small photos on tiles. Production build, phone size, slow 4G, 4x slower processor, 3 loads, main
  content shown: Electronics 4.6 s before, 1.0 s with small copies; Fashion 2.9 s before, 1.0 s. Measured with small
  copies made by a local stand-in, because the demo photos have none: with those the pages stay as slow as before.
  C5 is met for departments with uploaded photos. A search document gets the field when it is next written, or with a
  full reindex.
- 2026-12-28 — Found while checking SR-T29 on review and fixed: search was not told when staff edited, deleted, switched or
  tagged a photo, because those events did not name the product; and a photo's small copies reached search only when
  its cutout mark changed too.
- 2026-12-28 — Suggestion rows in the cart, the empty cart, the order confirmation and Orders ("Buy again") use the
  colour tiles; "Compare with similar items" loads small photos (SR-T29). A change of a category's name, address, colour
  or place rewrites its products in search (`reindex_category`, SR-T3), which took a full reindex before. Checked in
  Chrome on main with review's data, desktop and phone: Orders and cart (rows filled by hand), add from a tile. Tests
  A40 and E23 added. Review check open.
- 2026-12-28 — The quick-add sheet opens on the variant whose price the tile shows (SR-T4). `/departments` and
  `/wishlist` answer "not found" while the redesign is off (SR-P8), and the departments page takes its text from the
  messages. E23 passes on review: a department's colour reached search about 2 s after the change.
- 2026-12-29 — SR-D20 added: pale tint, equal tiles, "On sale" filter, quick price buttons. Order of work: `21`,
  "Order of work to launch", step 4.
- 2026-12-29 — SR-D21 added: points M1 to M13 taken from the colour demo, what was not taken and why, batch SRM, tests A71 to A83,
  C8 and E24. Nothing built yet.
