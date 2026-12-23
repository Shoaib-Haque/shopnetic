# 41 — Storefront Manual UI Tests

> Owner: product owner · Written 2026-11-24 · Run by hand against the review stack.
> Source rows: `04` (Groups 1–15), `12` section 13, `40` Group 16. Those documents say what must be true; this one is the walk-through.
> Seller and admin manual tests are kept outside git in `plan/Manual_UI_tests.txt`.

Notation: `T80` = manual test number (never reused). `[ ]` not run, `[x]` pass, `[F]` fail (add a note), `[-]` skipped.
Numbers in brackets at the end of a test are plan rows: 1.1–15.13 and 5b/6b/8.6b/9.3b/10.1b-style rows = `04`, 16.x = `40`, "12-x.y" = `12`.
"390", "768", "1440" = viewport widths in CSS pixels. "Fault" / "delay" = the fake server errors and slowness described below.

Tests T1–T79 were written 2026-11-18 to 2026-11-20 and updated to the behaviour of 2026-11-24. T6–T10, T13, T28 and T30 are admin tests and are not in this file.

## Rules for agents

- A change to a storefront flow updates the tests here in the same change (`CODING-RULES.md` J5).
- New tests take the next free number. Only the owner, or an agent that really ran the test, marks a box.

## Setup

- Storefront http://localhost:3010, admin http://localhost:3012 (admin@shopnetic.test), seller http://localhost:3011, Mailpit http://localhost:8026.
- Buyer: buyer@shopnetic.test. Passwords: packages/db/prisma/seed/demo/identity.ts. Always use localhost (not 127.0.0.1) in one session.
- Sizes: 1440 desktop, 768 tablet, 390 phone (DevTools Ctrl+Shift+M). Guest tests: private window.
- Real phone: `http://YOUR-PC-IP:3010` on the same Wi-Fi. Product photos may not load there.
- Restore every price, stock, seller status and DEV_* flag you change.

## Review settings that change results

`apps/api/.env` in review, checked 2026-11-24. Change, restart the API, test, change back.

- T82 needs PASSWORD_BREACH_CHECK=true (now false).
- T84 needs DEV_AUTH_RELAXED=false (now true: an unconfirmed buyer can sign in). Also affects admin TOTP, so put it back.
- T85 and T89 need DEV_RATE_LIMIT_DISABLED=false (now true: no limits).
- T64 is quicker with a shorter CHECKOUT_HOLD_TTL_MINUTES (default 15).

## Faking a slow or broken server

- Offline: DevTools > Network > Offline.
- Cart, checkout, addresses, orders and search-box calls: paste in DevTools > Console, then act; reload the page to switch it off:

```js
(()=>{const f=window.fetch;window.fetch=(u,i={})=>{const h=new Headers(i.headers);h.set('x-debug-fault','500');return f(u,{...i,headers:h})}})()
```

  For slow use 'x-debug-delay','3000' instead.
- Login, register, resend, and pages built on the server (home, listings, product, shop, brands): set DEV_FAULT_STATUS / DEV_FAULT_ROUTES or DEV_RESPONSE_DELAY_MS /
  DEV_RESPONSE_DELAY_ROUTES in the review apps/api/.env, restart the API, put back to 0/empty after. Pages can be cached for minutes.

## Tests

Suggested order: A to N top to bottom. Resiliency tests are the last lines of each group. About 187 tests.

### A. Register, verify, sign in, sign out (15)

_Prep: Private window. Emails arrive in Mailpit: http://localhost:8026. Use a new address such as test1@example.test._

- [ ] **T80** /en/register: white card, Email + Password ("At least 8 characters."), "Already have an account? Sign in". Submit empty -> one message per field. Bad email -> "Enter a valid email address." 7-character password -> "Use at least 8 characters." [1.1, 5.10]
- [ ] **T81** Register a new email with a good password -> button "Creating account…", then "Almost there. We sent a confirmation link to …". Register the SAME email again -> the same message (must not reveal that it exists). [1.1, 1.2]
- [ ] **T82** Very common password (e.g. password123) -> "This password has appeared in a data breach. Choose a different one." (needs internet; skip if the check is off). [1.1]
- [ ] **T83** Show / hide password eye on login and register; 44px target; works by keyboard. [5.10]
- [ ] **T84** Before confirming: sign in with that account -> "Confirm your email address before signing in." and the resend form. Send a new link -> "If that email has a pending account, a new confirmation link is on its way." and a second email in Mailpit. [3.1, 3.2]
- [ ] **T85** Resend 6 times within an hour -> "Too many attempts. Please wait a bit and try again." (limit 5 per hour). [3.2, 3.3]
- [ ] **T86** Open the newest link from Mailpit -> "Confirming your email…", then "Your email is confirmed. You can sign in now." + Go to sign in. Open the same link again -> "invalid or has already been used" + request a new one. [1.3]
- [ ] **T87** /en/verify-email?token=abc -> invalid-link message, no crash. [1.3]
- [ ] **T88** Sign in with the confirmed account -> lands on home, header "Hello, \<name\>". Wrong password -> "That email and password don't match." (same text for an unknown email). [2.1]
- [ ] **T89** 11 wrong logins within 15 minutes -> "Too many attempts…" (limit 10). Do this last: it blocks your IP for 15 minutes. [3.3]
- [ ] **T90** Sign out from the account menu, the phone drawer and /en/account (three times) -> "Signing out…", header back to "Hello, sign in", lands on home; Back button does not show account data. [2.3, 5b.6]
- [ ] **T91** Open /en/login?next=//evil.com and ?next=/en/login, then sign in -> goes to home, never to another site or back to login. [5b.3]
- [ ] **T27** Storefront idle: sign in, leave the tab > 15 min, then open the account menu / reload -> still signed in, no re-login. [2.2]
- [ ] **T29** Logout in one tab: sign out in tab A, then click around in tab B -> tab B goes to the login page (no error page), and signing in again works.
- [ ] **T92** Delay 1500 on login -> button spinner, cannot submit twice. 500 -> "Something went wrong. Please try again." Offline -> "We couldn't reach the server…". Same three on register and resend. [4.1, 4.2, 4.3]

### B. Header, account menu, phone menu, footer (16)

- [ ] **T93** Header on home at 1440: logo, department select + search, account, cart, teal strip. Total height 108px, no jump while loading. [5.1, 16.3]
- [ ] **T94** Teal strip shows only Electronics, Fashion, Home & Kitchen, Sports & Outdoors (first two at 390, strip does not scroll). "All" opens a menu: those four first, then every other category. Each link opens its category. [5.2, 16.3]
- [ ] **T95** Tab through the strip -> white focus ring complete on all four sides; each link 44px high. [16.22]
- [ ] **T96** Press Tab once on any page -> "Skip to main content" (44px high). Enter -> next Tab is inside the page, not the header. Check home, cart and checkout. [16.22]
- [ ] **T14** Signed out: header shows "Hello, sign in / Account". Open the menu -> Sign in + Create account. Reload: the account area shows a skeleton for a moment with no layout jump. [5b.1]
- [ ] **T15** Open a product page, open the account menu -> Sign in -> log in -> you land back on the same product page (incl. its query string), not on home. [5b.3]
- [ ] **T16** Signed in: header shows "Hello, <email name>". Menu -> Your account -> /en/account shows the email, "Email verified" and sign out. Sign out from the menu -> header returns to "Hello, sign in". Open /en/account signed out -> redirected to login?next=/en/account. [5b.4, 5b.5, 5b.6]
- [ ] **T97** Signed-in menu: email, Your account, Orders (opens /en/account/orders), Theme, Sign out. Arrow keys move, Esc closes and focus returns to the button. [5b.2, 5b.4]
- [ ] **T98** /en/account signed in: email, Email verified, orders card, sign-in & security, Sign out. Known: the orders text still says "once checkout opens" (outdated). [5b.5]
- [ ] **T17** Cart icon: links to /en/cart and shows a count badge when the cart has items (no badge when empty). [5b.7]
- [ ] **T99** Cart icon with 1 and with 3 items: badge rolls to the number, name read by a screen reader is "Cart, 3 items"; 100+ shows 99+. [5b.7]
- [ ] **T18** 390px (DevTools phone): no horizontal scroll; tap the menu icon -> drawer slides from the LEFT with a light header; Esc / X closes it and focus returns to the menu button; every tap target >= 44px. [5b.8, 5b.9]
- [ ] **T100** 390px drawer: greeting, Sign in / Create account or account links, categories (long names shortened), Help, Sell on Shopnetic, Theme, Sign out. Tab stays inside; any link closes it. [5b.8, 5b.9]
- [ ] **T19** Footer: locale line visible; legal links show "coming soon"; "Your account" goes to /en/account. [5b.10]
- [ ] **T101** Footer links all work (All products, All brands, New arrivals, Today's deals, Sell on Shopnetic, Your account, Create an account); "Back to top" scrolls up; no link to the staff admin. [5.8, 5b.10]
- [ ] **T26** Session read fails (block /api/auth/session or go offline, reload) -> header shows "Hello, sign in", never an error. [10.8]

### C. Theme and dark mode (5)

- [ ] **T102** Account menu -> Theme -> Dark, reload on home, search, product, cart: dark from the first moment, no white flash. Light with the computer set to dark: no dark flash. [16.4]
- [ ] **T103** Theme System, then switch the computer between light and dark with the page open -> page follows at once. Phone drawer has the same choice. [16.4]
- [ ] **T104** Walk every page in dark: home, /en/c/fashion, /en/search?q=tee, a product, cart, mini-cart, checkout 4 steps, confirmation, orders, order detail, brands, a brand, a shop, login, register, 404, zero results -> everything readable, teal buttons. Known: pale haze behind the mini-cart. [16.21]
- [ ] **T105** Red texts in both themes: "Out of stock" badge, login errors, address errors, declined payment, unavailable cart items, price-rise Remove (underline on hover, no red box). [16.21]
- [ ] **T106** Admin and seller portals look the same as before (login, one list, one form). [16.2, 5.9]

### D. Home page (9)

- [ ] **T107** Hero: headline, Shop all products (-> /en/search), Browse brands (-> /en/brands), picture sharp, no jump while loading. [5.4, 16.5]
- [ ] **T108** Department cards: four, each with sub-category tiles and "Shop \<name\>" at the bottom; a tile without a photo shows letters. DevTools Network: one tiles request from the server side, page shows no extra ones. Phone layout fits. [5.5, 16.6]
- [ ] **T109** Rails Trending / Top Deals / New Arrivals: arrows page forward and back, first and last arrow fade out, "View all" works, swipe on a phone. [5.6]
- [ ] **T110** Scroll slowly: each rail fades in once and never again on scrolling back. [16.7]
- [ ] **T111** Product card: photo, brand, two-line title, split price, "N offers from" or "Sold by"; whole card opens the product, brand name opens the brand page. Long brand names end in "…" (The Extraordinarily Long… on /en/search). [5.7, 12.6]
- [ ] **T112** Hover a card with the mouse -> small lift and shadow; tap on a phone -> no lift stays behind. [14.2, 16.9]
- [ ] **T113** Sell on Shopnetic band opens the seller site. [5.8]
- [ ] **T114** Home rails API failing (fault on /catalog/v1/merchandising): header, hero, departments and seller band still show, rails simply missing, no "New products are on their way". [10.1b]
- [ ] **T115** Department tiles API failing (fault on /catalog/v1/home/department-tiles): home still works, tiles show letters or the section hides. [16.25]

### E. Search box and suggestions (11)

- [ ] **T20** Type "te" -> after a short pause a panel shows suggestions, up to 3 categories (with counts) and up to 4 products (image, price); matched text is bold. Type fast -> no flicker of old results. Product rows are 40px thumbnails. "See all results for …" is the last row. [6b.1, 16.18]
- [ ] **T116** DevTools Network: type "cotton" quickly -> one suggest request; delete letters -> no new request for texts already typed. Type one letter -> no request. [6b.2, 6b.8]
- [ ] **T21** Keyboard: Arrow Down/Up moves the highlight, Enter opens the highlighted item, Esc closes the panel, Tab leaves it. With nothing highlighted, Enter runs a normal search. [6b.3]
- [ ] **T117** Press / on home and Ctrl+K -> search focused. Press / and Ctrl+K while in the price field, login email and checkout address -> nothing happens (the / is typed). [16.19, 14.13]
- [ ] **T118** Keyboard: type "tee", arrows to a product, Enter -> product opens. Esc closes, second Esc clears. Clear (x) button is 44px. [6b.3, 16.18]
- [ ] **T22** Pick a department in "All departments", then type -> suggestions are limited to that department. [6b.6]
- [ ] **T23** Run 2–3 searches, then focus the empty field -> "Recent searches" list (max 5, newest first, no duplicates); remove one (44px target) / Clear all works; survives reload. [6b.5]
- [ ] **T24** 390px: tap the search field -> full-screen search sheet, back/close returns to the page. [6b.7]
- [ ] **T119** Pick Fashion, type "tee", Enter -> /en/search?q=tee&categoryPath=fashion; field and department stay filled; Back restores them. [5.3, 6b.6]
- [ ] **T120** Screen reader (optional): after typing it says how many suggestions are available. [6b.4]
- [ ] **T25** Errors: x-debug-fault 500 on /api/search/suggest -> "Suggestions are unavailable right now. Press Enter to search." (Enter still searches). Delay 2500ms -> spinner, then the error after ~1.5s. DevTools offline -> the offline message. Restore flags after. [10.5, 10.6, 10.7]

### F. Listings: search results, categories, filters, sort, paging (23)

- [ ] **T121** /en/search?q=tee: "Results for “tee”", count, each product once. 4 / 3 / 2 columns at 1440 / 768 / 390, equal card heights, no sideways scroll. [6.1, 16.8]
- [ ] **T122** Sidebar: Department, Availability, Brands (first 8, "See N more" / "See less"), Price. Counts look right. [6.2]
- [ ] **T123** Tick two brands (e.g. Nike and Adidas) -> both kept, results from both, two chips. [6.3]
- [ ] **T124** Price 15 to 100 + Go -> chip "$15 – $100", other filters kept; 100 to 15 gets swapped; letters or negative numbers do nothing bad. [6.4]
- [ ] **T125** In stock only -> chip, out-of-stock cards disappear. [6.2]
- [ ] **T126** Three filters, remove the middle chip -> it fades out, others slide, grid top edge does not move. Clear all keeps the search text and sort. [6.5, 14.9, 16.10]
- [ ] **T127** Every sort: Featured, Price low-high, high-low, Newest, Best Selling -> order correct, filters kept, back to page 1. [6.6]
- [ ] **T128** Page links: 2, Next, Previous keep filters and sort; /en/search?page=999 -> "There are no more results on this page." + Back to page 1. [6.7]
- [ ] **T1** Open /en/search?page=2 directly -> "Back to page 1" link at top (goes to /en/search), cards of page 2, numbered pagination visible at the bottom. Reload -> same (no dead end). [6.13]
- [ ] **T2** Open /en/search -> "Load more products" -> page 2 appends, URL becomes ?page=2, numbered pagination hidden. Keep scrolling -> pages 3–4 auto-load, then "Load more" again from page 4; hard-cap notice after 10 pages. From a deep link (?page=2) scroll so page 3 streams in -> numbered pagination disappears, "Back to page 1" stays. (Needs a listing with 3+ pages; review has 35 products = 2 pages — use a broader catalog or more seed data.) [6.13, 6.14]
- [ ] **T3** Change a filter after loading several pages -> grid resets to page 1 instantly (no stale rows). [10.2]
- [ ] **T129** Load more, open a product, press Back -> same position and the same loaded products. [6.13]
- [ ] **T130** More than 240 products (needs a large catalog): after 10 pages "Showing … refine your filters or go to page N". [6.14]
- [ ] **T131** /en/c/fashion: breadcrumbs, title, department tree; open a sub-category and come back up. [6.8]
- [ ] **T132** /en/c/t-shirts -> address becomes /en/c/fashion/mens-clothing/t-shirts; with ?brand=nike the query is kept. [6.9]
- [ ] **T133** /en/c/nope, /en/p/nope, /en/shop/nope, /en/brands/nope, /en/account/orders/NOPE -> "Page not found" / "Order not found" inside the normal header. /en/nope -> plain light 404 page (accepted). [6.10, 7.15, 16.20]
- [ ] **T134** /en/search?q=xyznonexistent99 -> "No matching products found", spelling hint, Browse all products; with filters -> "Try removing one." + Clear all filters. [6.11, 16.20]
- [ ] **T135** Phone: Filters (n) sheet slides up from the bottom, choosing a filter applies it and closes; Sort works. [6.12, 14.8]
- [x] **T136** Phone: drag the sheet down a little -> springs back; a third -> closes; tap the handle -> closes; tap the handle again after a spring-back -> still closes. (Passed by owner 2026-11-24.) [16.11]
- [ ] **T137** Delay on /catalog/v1/search: change filter, sort, page -> shimmer boxes at once, no old rows, boxes match the final layout. [10.2, 16.23]
- [ ] **T138** Search engine down or 500 on /catalog/v1/search -> "We couldn't load these products" + Try again, never "no results". [10.2b, 10.3]
- [ ] **T11** Listing "Load more" with API fault (x-debug-fault 500 / DEV_FAULT_STATUS) -> friendly error + "Try again", existing cards stay. Offline (DevTools) -> offline message, not the generic one. Restore flags after. [6.14]
- [ ] **T12** Slow API (DEV_RESPONSE_DELAY_MS > 5000 on search) -> "Load more" shows the error state after ~5s, no hang. [6.14]

### G. Product page (20)

_Prep: Main product: /en/p/classic-cotton-tee_

- [ ] **T52** Classic Cotton Tee: choose Black / White / Blue -> URL gets ?v=…, main photo + thumbnails switch to that colour only (Black also shows the back view). Price/stock line update for the chosen size. [7.2, 7.7]
- [ ] **T53** A size/colour combination that doesn't exist -> shown struck through/disabled with a short reason; still focusable by keyboard; choosing it never adds a non-existent variant to the cart. [7.3]
- [ ] **T139** Open without ?v= -> first in-stock choice selected. On Black/S choose M -> instant, address gets ?v=…, Back button does not step through choices. [7.1, 7.2]
- [ ] **T140** On Black/S pick Blue -> jumps to the nearest existing size. [7.3]
- [ ] **T141** /en/p/galaxy-s-flagship -> Storage first, then Color with swatches; targets 44px. [7.4]
- [ ] **T142** Copy a ?v= link into a private window -> same choice. ?v=00000000-0000-7000-8000-000000000000 -> default choice + "That option is no longer available — showing the closest match." [7.5, 7.6]
- [ ] **T143** Switch Black, Blue, Black -> only that colour's photos; a size change keeps the current photo; photos cross-fade without a jump. [7.7, 14.3]
- [ ] **T54** Gallery: click thumbnails, "View larger image" opens the zoom view, Esc closes. A pending (unmoderated) image never shows. [7.8]
- [ ] **T144** Mouse over the main photo -> zoom under the pointer. Viewer: arrow keys move one photo, "Image 2 of 3", Esc closes and focus returns to the button. [7.8]
- [x] **T145** Phone: swipe photos (dots follow), open viewer, pinch, double-tap, swipe down. (Passed by owner 2026-11-24.) [16.13, 14.14]
- [ ] **T146** /en/p/quiet-comfort-headphones -> play-badge thumbnail starts a normal video player. [7.9]
- [ ] **T147** Buy box: price, list price struck through when on sale, In Stock / Only N left, delivery, Sold by (opens the shop), condition, other sellers. [7.10]
- [ ] **T4** Product whose sale has ended -> listing card + PDP show the regular / next-best price, not the old sale price (sweeper fixes it within ~5 min of the end time). [9.3b, 7.10]
- [ ] **T5** PDP with a sale ending in more than 48h -> "Sale ends <date>" (UTC date). Less than 48h -> "Ends in Xh Ym", ticks each minute; at 0 the line disappears (price updates on reload). [7.10]
- [ ] **T55** PDP with no sellable offer (e.g. /en/p/fx-vol-2) -> "No seller currently offers this option." or "Currently unavailable", Add to Cart disabled or absent; the card on listings shows "Out of stock". [7.10, 7.11]
- [ ] **T148** About this item and Product details: headings and lists readable, outside links open normally. "More in \<category\>" rail when others exist. [7.12, 7.13]
- [ ] **T149** Phone: one column, no sideways scroll. [7.14]
- [ ] **T150** Card -> product: picture morphs into the gallery (Chrome). Back is instant (accepted). Firefox: instant both ways. Page changes cross-fade. [14.10, 14.11, 16.12]
- [ ] **T151** fx-long-title, fx-emoji-title, fx-mega-variants, fx-no-variants pages -> layout holds, nothing overflows. [7.14]
- [ ] **T152** Product API failing (500 on /catalog/v1/products) -> "Something went wrong" + Try again, header still there. [10.2c, 10.3]

### H. Add to cart and mini-cart (8)

_Prep: Guest, private window_

- [ ] **T31** Guest, open a product (e.g. Classic Cotton Tee) -> Add to Cart -> drawer from the right: "Added to Cart", item, Qty, subtotal, "Calculated at checkout", View Cart, "Sign in to check out". Header badge = 1. Page doesn't navigate. [11.3, 12-1.3]
- [ ] **T153** Add: a small copy of the photo flies to the cart icon, badge pops and rolls, then the drawer opens. [14.1, 16.14]
- [ ] **T32** Add the same item 10+ times (or set qty high) -> drawer says "Only N available" when the qty was capped (max 10 per line). [11.3]
- [ ] **T33** Header cart icon -> goes to /en/cart (does NOT open the drawer). [11.3]
- [ ] **T154** Keyboard: Enter on Add to Cart, Tab stays inside the drawer, Esc -> focus back on Add to Cart. Same with the X and a click on the overlay. View Cart -> goes to the cart. [11.3, 16.22]
- [ ] **T43** PDP under 768px: sticky bottom bar (thumb, price, Add to Cart) appears only when the main buy box is off screen; never covers toasts. [11.2, 12-1.2]
- [ ] **T155** Sticky bar never covers toasts or the footer; its Add to Cart also gets focus back after closing. [11.2, 14.14, 16.15]
- [ ] **T156** 500 on add -> "Could not add item to cart", no drawer, badge back, focus on Add to Cart. Offline -> "Network error adding item to cart". Delay 3000 + Enter twice -> one item only. [10.16]

### I. Cart page (21)

_Prep: Steps for price and stock changes use the admin; restore everything after._

- [ ] **T157** Empty cart, desktop and phone: picture, title, Continue shopping (-> /en/search); saved items stay visible below. [11.1]
- [ ] **T34** /en/cart with items from 2 sellers -> one card per seller ("Sold by", seller subtotal); summary shows subtotal, shipping/tax "Calculated at checkout"; no trust/claims text (no "Buyer Protection", no "Verified"). [11.4, 12-1.4]
- [ ] **T35** Stepper: + / − change qty; − disabled at 1; + disabled at the limit; press + three times quickly -> ends at +3, totals and badge follow. Condition badge shows only for non-new items (e.g. "Refurbished – good"). [11.5, 12-1.5]
- [ ] **T36** Remove -> line disappears, badge drops at once, toast "Removed from cart" with Undo + timer. Undo -> line + badge back. Remove again and wait 20s -> stays gone after reload. Remove, then leave the page immediately -> gone on return. [11.8, 10.12, 12-1.8, 12-2.4]
- [ ] **T37** Save for later -> line moves to "Saved for Later (n)", toast "Saved for later". Move to Cart -> back in the cart. Trash on a saved item -> removed. Save every line -> page shows "Your cart is empty" with saved items still listed. [11.9, 12-1.9]
- [ ] **T38** Guest, cart page: "Sign in to check out" (right-hand summary, phone bar and mini-cart) -> login page; after sign-in you land on checkout or the cart, never on home. Signed in: "Proceed to checkout" is enabled and goes to /en/checkout. [11.10, 12-1.10]
- [ ] **T158** Delay 3000, press + three times quickly and again during the save -> number, line total and order total change at once and roll; + never greys out or loses focus; final number saved (reload to confirm). [10.14, 16.16, 14.12, 14.15]
- [ ] **T159** Screen reader (optional): change a quantity -> whole final total, once, no single digits. [16.17]
- [ ] **T39** Price rise: raise a cart item's offer price (<30%), reload cart -> amber row "Price increased from $X to $Y" with Accept new price / Remove; banner "Some items in your cart need attention" + Review (scrolls to it); checkout disabled. Accept -> row gone, new price used, checkout enabled. [11.6, 10.17, 12-1.6, 12-2.8]
- [ ] **T40** Price drop: lower an offer price, reload -> new price with old price struck through; reload again -> still shown. [11.6, 10.17]
- [ ] **T41** Out of stock: set an offer's stock to 0, reload -> line in "Unavailable items" with "out of stock" (not "paused"), not in totals, checkout disabled; Save for later or Remove clears it. Restore stock -> line returns to normal. Restore all prices/stock after T39–T41. [11.7, 10.17, 12-1.7]
- [ ] **T42** Guest: add 2 items + save 1 for later -> sign in -> buyer cart contains them (quantities summed, max 10), saved item present once even if the buyer had already saved it; badge shows the merged count without reload. [11.4]
- [ ] **T44** Cart: sticky bottom bar with subtotal + checkout button; all buttons >= 44px; no horizontal scroll. [11.4]
- [ ] **T160** While a toast with Undo shows, remove a second line -> the first is committed, only one Undo toast. [11.8]
- [ ] **T161** Remove, then close the tab at once -> still removed when you come back. [10.12]
- [ ] **T162** Cart with a paused, removed and suspended-seller item -> each shows its own reason. [11.7]
- [ ] **T163** Delay on cart load -> shimmer boxes match the final layout. [10.9, 16.23]
- [ ] **T45** API down / 500 on cart load -> "Unable to load cart" + Try again (works after restore). 500 on + -> "Failed to update quantity", qty and totals roll back. 500 on Save for later / Move to Cart -> its own error toast, the line stays. [10.10, 10.13, 16.24, 12-2.2, 12-2.5]
- [ ] **T46** Change a line's qty in tab A, then press + in tab B -> toast "Cart was updated in another window", tab B shows tab A's qty. [10.15, 12-2.7]
- [ ] **T47** Offline after the cart loaded -> cart stays, offline banner, all buttons disabled; back online -> works. PDP Add to Cart offline -> "Network error adding item to cart", no drawer. [10.11, 16.26, 12-2.3]
- [ ] **T164** Two tabs open a cart with an unavailable line at the same time -> one notice per line, no duplicates. [10.18]

### J. Brands and shops (13)

- [ ] **T48** /en/brands -> brands listed A–Z with logos; brands without a logo show a letter/placeholder (not a broken image). The A–Z jump bar scrolls to that letter; letters with no brands are disabled. All targets >= 44px at 390px. [12.1]
- [ ] **T49** Click a brand -> /en/brands/\<slug\>: brand name + its products only; product cards open the right PDP. [12.2]
- [ ] **T50** /en/brands/does-not-exist -> 404 page ("not found"), not an error page or an empty brand. [12.4]
- [ ] **T51** Archived/restricted brand (admin) -> not in the directory; its URL gives 404. Restore it -> it comes back. [12.4]
- [ ] **T165** /en/brands/fx-merged-brand -> address becomes /en/brands/fx-no-aliases. [12.3]
- [ ] **T166** An active brand with no products (find one in admin) -> "No products available" page, not 404. [12.5]
- [ ] **T167** Brand page: filters work, Brand filter is hidden; delay -> shimmer; 500 -> error + Try again. [12.2, 12.8]
- [ ] **T168** /en/shop/shopnetic-retail and /en/shop/apex-sellers: header, product count, based in, selling since; the tee shows each shop's own price ($19.99 / $16.99 with list price struck). [8.1, 8.2]
- [ ] **T169** Shop search "galaxy" -> 1 result, text kept, site search stays empty. Sort offers only Featured and Newest. [8.3, 8.4]
- [ ] **T170** Shop filters: Electronics + In stock only -> chips; no price filter. Phone: 2 columns, no sideways scroll. [8.5, 8.8]
- [ ] **T171** /en/shop/fx-seller-review, fx-seller-suspended, fx-seller-offboarding -> 404. [8.6]
- [ ] **T172** Admin: suspend Apex Sellers -> its shop is 404 and its offers leave search within a minute; re-approve -> back. Restore after. [8.6b]
- [ ] **T173** Search engine down, open a shop -> all its products under "Search and filters for this store are temporarily unavailable…". [10.2d]

### K. Checkout (27)

_Prep: buyer@shopnetic.test, items from 2 sellers. Test cards only; never type a real card._

- [ ] **T56** Guest opens /en/checkout -> "Sign in to check out" card; sign in -> back on checkout (not home). "New to Shopnetic? Create an account" link works. [13.1]
- [ ] **T174** Empty cart, open /en/checkout -> sent back to /en/cart. [13.2]
- [ ] **T57** Step 1: saved addresses listed, the default has a "Default" badge. "Deliver to this address" -> step 2 opens, step 1 collapses with a "Change" link and the chosen address. [13.3]
- [ ] **T58** "Add a new address": submit empty -> one message per field (name, street, city, state, ZIP). Bad ZIP "123" -> "ZIP code must be 5 digits or ZIP+4…". Bad phone "555" -> E.164 message. Valid -> "Use this address" saves it and continues; tick "Make this my default address" -> it becomes the default next time. Focus jumps to the first bad field. Cancel closes the form. [13.3]
- [ ] **T175** 20 saved addresses -> "You have reached the limit of 20 saved addresses…". 101-character name, 61-character city -> field messages. [13.3]
- [ ] **T59** Step 2 Delivery: one block per seller ("Sold & shipped by …", "Ships in N days", shipping cost or FREE: $4.99 per seller, FREE when that seller's items reach $50.00). Summary: Items (n = total units, not lines), Shipping & handling, Tax (exact once an address is set, plan/33 TX2), Order total — numbers add up. [13.4]
- [ ] **T60** Step 3 Payment: "Test mode" badge, 3 test cards. Pick "Visa – Authorized (Success)" -> "Continue to review". [13.5]
- [ ] **T61** Step 4 Review: items per seller with "Qty: n", "Items held for mm:ss" countdown ticking, "Place your order". "Change" on any earlier step reopens it and keeps the other choices. [13.6]
- [ ] **T62** Place your order -> button shows "Placing order..." and is disabled -> confirmation page. Cart badge goes to 0. [13.7]
- [ ] **T63** Edge: change the shipping address on step 1 after reaching step 4 -> totals (shipping/tax) recalculate. [13.4]
- [ ] **T176** Steps open and close smoothly; last 5 minutes of the hold show the countdown ring. [14.4, 14.5]
- [ ] **T177** Reload on step 4 -> page recovers (no blank page, cart still there). Back to cart and return works. [13.6]
- [ ] **T178** Phone: the same flow end to end; bottom button never hidden; no sideways scroll. [13.4, 13.5, 13.6]
- [ ] **T179** Keyboard only: whole checkout from step 1 to Place your order, focus always visible. (Payment and order steps not walked yet.) [16.22]
- [ ] **T64** Hold expiry: on step 4 wait for the countdown to end (or ask Claude to expire it) -> "Your stock hold has expired." + "Hold items again"; click it -> countdown restarts, address/payment choices kept, Place works. [15.6]
- [ ] **T65** Stock taken: during step 4 set an item's stock below your qty -> Place -> "Some items in your cart have limited stock…" with "Only N available" on that line; no hold-expired banner at the same time. Fix qty -> place works. [15.7]
- [ ] **T66** Price change: raise an offer price during step 4 -> Place -> "Prices or taxes changed — review your new total…" with Old Total -> New Total (different numbers). Place again -> succeeds with the new total. [15.8]
- [ ] **T67** Card declined: choose "Card Declined (Error)" -> Place -> back on step 3 with a red message INSIDE the step ("Your card was declined. Please choose another payment method."), focused, no toast. Choose another card -> message gone. Decline again -> shown again. "Insufficient Funds" has its own text. Continue (step button AND order-summary button), then Change -> old message must not return. Visa Success -> Place works. [15.9]
- [ ] **T68** Double click: click "Place your order" twice fast -> exactly one order (check Your Orders), no error toast. [15.4]
- [ ] **T69** Two tabs: open step 4 in two tabs, Place in tab A, then Place in tab B -> tab B goes to the SAME confirmation (same order number), no second order. [15.5]
- [ ] **T70** Offline on step 4 (DevTools Offline) -> Place -> "You are currently offline…", button usable again when online. [15.3]
- [ ] **T71** Server faults on place: 500 -> toast "Something went wrong while placing your order. Please try again." (never raw server text), stays on checkout, retry works; 429 -> "Too many requests…". Delay 3000 -> spinner, no double submit. [15.2]
- [ ] **T72** Session: stay on step 4 > 15 min (access token expires), then Place -> works without a re-login. [15.10]
- [ ] **T180** On step 4 delete the sn_rt cookie and sn_at cookie (DevTools > Application), Place -> login, then back to checkout. [15.10]
- [ ] **T181** 500 on hold (entering step 4) -> message + Try again, choices kept. Delay 3000 on every checkout call -> skeleton same size, buttons locked. [15.1, 15.2]
- [ ] **T182** Abandon step 4 until the hold ends, wait a minute -> stock is free again (another buyer can add it). [15.13]
- [ ] **T73** Reduced motion (OS setting on) -> step changes and the confirmation check appear instantly, no slide/burst. [15.12]

### L. Orders (8)

- [ ] **T74** Confirmation: "Order placed, thank you!", "Order #…", placed date and time with "UTC", shipping address, one block per seller ("Shipment 1 of 2", "Sold by …"), Payment Summary with Grand Total = checkout total. "View your orders" works. [13.8]
- [ ] **T183** Confirmation check mark draws once; loading fades into content. [13.8, 14.6, 14.7]
- [ ] **T75** Reload the confirmation page -> same data (not an error). Open another buyer's order number -> "Order not found". [15.11]
- [ ] **T76** /en/account/orders -> newest first: "Order #…", date, item count, Total, Status, "View order details". More than one page -> "Load more orders" appends. [13.9]
- [ ] **T77** New buyer with no orders -> "No orders placed yet" + "Start shopping". [16.20]
- [ ] **T78** Order detail page -> same items/totals as the confirmation, status "Placed", timeline (Order placed / confirmed / shipped / delivered) with only "Order placed" done; unknown order number -> "Order not found" + link back. [13.9]
- [ ] **T184** Orders list on a phone: no sideways scroll, order numbers not broken; desktop: table, the order number is the link. [13.9]
- [ ] **T79** API down (x-debug-fault 500) on the orders list / confirmation -> error message + "Try again", no blank page. [15.11]

### M. SEO and links (view page source or curl) (5)

- [ ] **T185** /robots.txt blocks /api, account, cart, checkout, search and names the sitemap. /sitemap.xml lists home, categories, products, brands. [9.1, 9.2, 12.7]
- [ ] **T186** Source of a product: JSON-LD Product with price and stock, title, description, canonical without ?v=. With ?v= -> that variant's data. [9.3, 7.5]
- [ ] **T187** Source of /en/c/fashion: index; with a filter, ?page=2 and /en/search: noindex. Breadcrumb + item list data. [9.4, 9.5]
- [ ] **T188** Source of a shop and a brand: Store / Brand + breadcrumb data; in-store search is noindex. [8.7, 12.7]
- [ ] **T189** Set an offer's sale to end in a few minutes -> price and "Sale ends" in the page; after the end the regular price everywhere within about 5 minutes. [9.3b]

### N. Accessibility, motion, speed (whole site) (6)

- [ ] **T190** Reduced motion on (computer setting): rails visible at once, no flying photo, plain numbers, sheet and drawer appear at once, chips vanish at once, sheet does not drag. [14.7, 14.8, 14.15, 15.12, 16.7, 16.14]
- [ ] **T191** axe DevTools extension on home, search, product, cart, checkout, orders, in light and dark -> 0 serious. [16.21]
- [ ] **T192** Text size: nothing under 12px, Inter font on every page. [16.1]
- [ ] **T193** Lighthouse mobile on a production build: LCP 2.5s or less, CLS 0. KNOWN FAIL 2026-11-24 (3.2–5.2s); separate task. [16.5]
- [ ] **T194** Second browser pass: Firefox and Safari/iPhone - home, search, product, cart, checkout. [14.10]
- [ ] **T195** Offline on any page: content stays, a connection message (not "something went wrong"); back online everything works. [10.4, 16.26]

### O. Order lifecycle, COD, cancel & notification bell (OL-5 to OL-8) (6)

- [ ] **T196** Order detail (`/en/account/orders/[orderNumber]`): steps + history per parcel, delivery code revealed after pickup (`card` only), and late badge if ship-by passed without pickup. [42 section 13: 3.1, 3.3]
- [ ] **T197** Buyer cancel: cancel an unpacked parcel (or packed with declined card) with reason + optional note -> status `cancelled`, card hold voided / stock returned, confirmation email sent. [42 section 13: 3.4, 5.1]
- [ ] **T198** Cash on delivery checkout: available when verified & under limit; disabled with reason when unverified or over limit; hidden when buyer is COD-blocked. [42 section 13: 4.1, 4.6, 4.7]
- [ ] **T199** Buyer notification bell: signed-in header shows unread badge (capped at `99+`), updates live or within a minute, click marks read and opens order, "Mark all as read" clears unread state. [42 section 13: 5.7]
- T200 and T201 are seller and admin tests: moved to `plan/Manual_UI_tests.txt` section 5 (same numbers).

### P. Reviews, Q&A, reports, disputes (`35`) (9)

Use buyer@shopnetic.test. Delivered card parcels on review: SN-261125-7ADM2G, SN-261125-6DCAJ5, SN-261125-9M6FQK (delivered 2026-11-25, so disputes are possible until about 2026-12-02). Delivered cash parcel: SN-261126-4KYJ6B.

- [ ] **T202** Write a review: open SN-261125-7ADM2G > "Write a Product Review" on the parcel > 4 stars, headline, text, one photo > Submit -> "Thank you! Your review has been published." The product page shows it with "Verified Purchase"; average and count change; the 4-star filter shows it. [35 section 2]
- [ ] **T203** Review form errors: submit with no stars, a 2-letter headline and a 5-letter text -> one message under each field ("Please select a star rating…", "Headline must be between 3 and 128 characters.", "Review text must be at least 10 characters."); the form keeps what you typed. [35 section 2]
- [ ] **T204** Edit and hidden review: edit your review -> "Edited" tag. Let admin hide it (T228), then edit it again -> it stays off the product page (not published again). [35 section 2]
- [ ] **T205** Not allowed: on a product you never received, there is no write button, or it says "Only buyers with a delivered order can review this product." [35 section 2]
- [ ] **T206** Helpful: on someone else's review click "Helpful" -> count goes up by 1; double click and reload -> still +1 only. [35 section 2]
- [ ] **T207** Q&A: ask "ok" -> "Please enter at least 5 characters…"; ask a real question -> "Your question has been posted." and it shows at once. Answer it -> "Verified Buyer" badge when you bought the product. After the seller answers (T224) the answer shows "Seller". [35 section 3]
- [ ] **T208** Report a product: on a product with 2 sellers (fx-vol-28) > "Report this product" > type "x" -> "Please provide at least 10 characters of details." (no browser bubble); write a real reason > Submit -> "Report submitted for review." Admin sees it with the buy-box seller already chosen (T230). [35 section 3]
- [ ] **T209** Open a dispute: SN-261125-6DCAJ5 > "Open A-to-Z Dispute" > reason, a 5-letter message -> length message; a real message > "File dispute" -> "Dispute DISP-2026-… opened. Escrow is frozen pending resolution." Open the order again -> "A dispute for this parcel is already open." On the cash parcel SN-261126-4KYJ6B -> "Cash on delivery parcels are handled by support." On a parcel not delivered yet -> no dispute button. [35 section 4]
- [ ] **T210** Dispute result: after admin grants it (T229) the parcel shows the refund, a refund email arrives in Mailpit, the bell shows it. After a denied dispute: an email says so and no refund is made. [35 section 4]

### Q. Notifications, Web Push and live pages (`15`) (9)

- [ ] **T211** Live order page: keep SN-… (a pending or confirmed parcel) open; in the seller app mark it packed -> the steps show "Packed" within about 2 s, no reload, nothing jumps. [15 section 5: 3]
- [ ] **T212** Live product page: keep a product page open; in the seller app change that offer's stock or price -> the page refreshes within about 2 s (stock text or price changes). Also: start checkout for that product and pay with the "Card Declined" test card -> the page refreshes again (stock back). [15 section 5: 2]
- [ ] **T213** Preferences (`/en/account/notifications`): only buyer events; every Email switch says "Always on" and cannot be turned off; Push only on Parcel on its way, Parcel delivered, Refund issued; change a switch > Save > reload -> kept. At 390 every switch is at least 44×44 px, no sideways scroll. [15 section 2]
- [ ] **T214** Enable push: click "Enable push alerts" -> Chrome asks -> Allow -> enabled text and a "Disable push alerts" button. Do it again in a private window and click Block -> "Browser push permission was denied.", nothing breaks. In a browser without push -> "not supported" text. [15 section 2]
- [ ] **T215** Receive a push: with push on, let delivery staff pick up one of your card parcels -> a system notification "Order … is on its way" within a minute; click it -> your order page opens on this site. Sign out -> the next event sends no push to this browser. [15 section 2]
- [ ] **T216** Quiet hours: set quiet hours around the current time (timezone of your PC) > Save; trigger a push event -> no push now, the email still arrives; after the quiet hours end the push comes. [15 section 2]
- [ ] **T217** Bell: a new order step -> badge within a minute; open the bell -> the item opens the order and the count clears; with more than 99 unread -> "99+". [42 section 13: 5.7]
- [ ] **T218** Case emails: cancel a pending card parcel yourself ("It is late") -> Mailpit (http://localhost:8026) has "Order …: parcel from … cancelled" with "You cancelled your parcel…" and no in-app item for yourself; the seller gets "Order … was cancelled" with "The order was late." [15 section 2]
- [ ] **T219** Errors: with DevTools offline, submit a review, a question, a report and a dispute -> a plain "offline" or "Could not …" message, the window stays open with your text; back online, submit once -> one request (Network tab), one toast. Double-click Submit -> still one. [35, 15]

## R. Coupons (Batch C1b)

- [ ] **T237** Public coupon badges: open `/en/shop/apex-sellers` and a product sold by Apex Sellers -> public platform coupon (`Save 10% with code WELCOME10`, or `Save 12.5% ... (on orders over $20.00)` when min spend > 0) shows; coupons with `appliesToSaleItems: false` stay hidden on sale-priced buy boxes; private codes (`APEX5`) never appear on product or shop pages. [34 section 5]
- [ ] **T238** Apply & stack coupons at checkout: with items from Shopnetic Retail and Apex Sellers in `/en/checkout`, apply `WELCOME10` then `APEX5` -> both chips (`WELCOME10 -$...`, `APEX5 -$...`) appear, `Discounts:` row and per-parcel discount row update, and removing a chip recalculates totals. Place order -> buyer order detail page (`/en/account/orders/<orderNumber>`) and order confirmation email in Mailpit show the discounts. [34 section 5]
- [ ] **T239** Coupon validation & placement guard: enter an unknown code, an unmet-min-spend code, a reused per-buyer code (`You have already used this promo code.`), or a second code in the same slot -> plain localized error under the Promo code field and typed code remains in the input. Pause or exhaust a held code before clicking "Place your order" -> banner drops the chip, explains the change, and shows old and new order totals. [34 section 5]
- [ ] **T240** Coupon resiliency & mobile (390px): at 390px, promo input, chips (remove tap target >= 44x44px), and totals fit with no horizontal scroll. With DevTools offline or synthetic 500 on Apply -> localized error message appears under the field; double-clicking Apply fires only one `POST /coupons` request. [34 section 5]

### R2. Free-shipping codes (Batch C2)

- [ ] **T246** Free-shipping badge: open a product page and `/en/shop/apex-sellers` -> "Free shipping with code SHIPFREE (on orders over $25.00)" shows next to the WELCOME10 badge; APEXSHIP (private) never shows. [34 section 8]
- [ ] **T247** Stack three codes: cart with an Apex Sellers item ($20+) and an item from another shop; in `/en/checkout` apply `WELCOME10`, `SHIPFREE`, `APEXSHIP` -> three chips; Apex parcel header shows the struck shipping price and "Shipping: FREE with APEXSHIP", the other parcel "Shipping: FREE with SHIPFREE"; summary shows "Shipping discount -$..."; Order total = items - discounts + shipping - shipping discount + tax. Apply `SHIPFREE` again -> "You already have a promo code applied for this slot…". [34 section 8]
- [ ] **T248** Minimum spend and threshold: with only a $10–20 item, apply `SHIPFREE` -> "Spend $x more on eligible items to use this code." (amount counts items after WELCOME10). If admin "free shipping over $X" is set, a cart just above $X that drops below it after WELCOME10 now pays shipping (threshold uses items after discounts). [34 CP-D19]
- [ ] **T249** Place and check: place the T247 order -> buyer order page shows "Shipping discount" per parcel and in the Payment Summary; the confirmation email in Mailpit shows the parcel discounts. Cancel all parcels -> uses of the three codes come back (apply them again in a new checkout). [34 section 8]

### R3. Automatic spend tiers (Batch C3)

- [ ] **T254** Public badges & guest cart nudge: resume `"Spend more, save more"` (admin) and `"Apex bundle"` (seller); open a non-sale Apex Sellers product (`/en/p/...`) and `/en/shop/apex-sellers` -> badges show `"Spend $60.00 save $6.00"` and `"Spend $100.00 save $15.00"`; add 1 non-sale Apex item (< $60) as guest -> `/en/cart` shows `"Spend $... more to save $6.00"` with `[role="progressbar"]`. [34 section 9]
- [ ] **T255** Checkout stacking & 390px: sign in as buyer with >= $100 non-sale Apex items -> `/en/checkout` shows both spend tiers (`-$6.00`, `-$15.00`) plus applied `WELCOME10` and `SHIPFREE`, and next-step nudge (`$200 -> $40`); at `390px` viewport there is no horizontal overflow. [34 section 9]
- [ ] **T256** Order & email: place the T255 order -> buyer order detail and Mailpit confirmation email show the spend-tier savings. [34 section 9]
- [ ] **T257** Promotion changed notice: pause an active spend tier after checkout summary loads, then click Place Order -> `TOTAL_CHANGED` banner (`Prices or taxes changed …`) appears and reloads the checkout summary cleanly (`PROMOTION_CHANGED` is only for a concurrent budget/status race inside the place transaction). [34 section 9]

### R4. Buy X, get Y (Batch C4)

- [ ] **T261** Badges & guest nudge: seller resumes `"Apex 3 for 2"`; open `/en/shop/apex-sellers` -> badge `"Buy 2, get 1 free"`; open the tee `/en/p/fx-mega-variants`, pick Gray / XXL (Apex buy box) -> same badge; as guest add 1 -> `/en/cart` shows `"Add 2 more from Mega Combinatorial Tee (60 variants) to get 1 free"` with a product link. [34 section 10]
- [ ] **T262** FREE line & next set: 3 tees -> banner `"Buy 2, get 1 free — you saved $30.99"`, the line shows the struck price and `Deal −$30.99`; 5 tees -> `"Add 1 more … to get 1 free"`; 7 tees -> $61.98 saved and no nudge (max 2 sets). With 3 tees the seller subtotal is $61.98 and the summary shows `Automatic savings −$30.99` and Estimated Total $61.98. [34 section 10]
- [ ] **T263** Checkout stacking & 390px: resume both seeded tiers; as buyer with 5 tees `/en/checkout` shows rows `Buy 2, get 1 free −$30.99`, `−$6.00`, `−$15.00`, a code under `Discounts`; the tier nudge counts items after the deal ($200 − $123.96 = $76.04); at 390px nothing scrolls sideways. [34 section 10]
- [ ] **T264** Changed deal & orders: pause the deal after the review step, click Place -> old/new total banner; resume, place -> confirmation and `/en/account/orders/<no>` show the deal row above the tier rows and add up to the grand total; cancel the parcel -> deal use reversed. [34 section 10]

### R5. Seller volume prices (Batch C5)

- [ ] **T269** PDP table & badge: seller resumes the volume price on the Apex tee; open `/en/p/fx-mega-variants`, pick Gray / XXL (Apex buy box) -> `"Buy more, save more"` with `3+ · 5% off` and `5+ · 10% off`; `/en/shop/apex-sellers` and search show `"Volume discount"` on the tee card. [34 section 11]
- [ ] **T270** Cart price & nudge: 2 tees -> `"Add 1 more to save 5% on this item"` under the line; 3 tees -> unit price $29.45 with the struck $30.99 and `Volume price −5%`, nudge `"Add 2 more to save 10% instead"`; 5 tees -> $27.90, no nudge; no price-change alert appears at any step. [34 section 11]
- [ ] **T271** Stacking, change & order: with 5 tees and `"Apex 3 for 2"` resumed, checkout shows $27.90 each and the deal row `−$27.90`; pause the volume price after the review step, Place -> old/new total banner; resume, place -> the order line shows `Volume price −10%`; seller page `You earn` uses $27.90. [34 section 11]

### R6. Loyalty points, daily check-in and expiry (Batches C6a, C6b)

Seed (`db:seed:dev`): buyer@ has 1,500 points. 100 points = $1.

- [ ] **T276** Points page: account menu -> `Your points` -> `/en/account/points` shows `1,500 points`, `Worth $15.00`, the three rules, the check-in card and the history (`Adjusted by Shopnetic +1,500 pts`, `1,500 left, expire on <date a year ahead>`). [34 section 12 LP7]
- [ ] **T277** Use points at checkout: 2 Apex tees -> `/en/checkout` -> the `Use points` box says `You have 1,500 points ($15.00)` and is pre-filled with the most usable points; type `150` -> `Use steps of 100 points.`; type more than the limit -> `You can use up to … points on this order.`; type `1000` -> chip `1,000 points −$10.00`, summary row `Points: −$10.00`, tax goes down, shipping does not change; step 4 parcel row `Points: −$10.00`; the `x` on the chip removes them. A buyer under 500 points sees `You can use points from 500 points.` [34 section 12 LP4, CP-D44]
- [ ] **T278** Place and give back: place with 1,000 points -> confirmation and email show `Points −$10.00`; the order page parcel row shows `Points −$10.00`; `/account/points` shows `Used at checkout −1,000 pts` with the order link and the balance is 500. Cancel the parcel -> notice `Your 1,000 points for this parcel were given back.`, history `Given back +1,000 pts`, balance back. [34 section 12 LP5, CP-D49]
- [ ] **T279** Earn on delivery: after a parcel is delivered (delivery staff flow), the order page shows `You earned X points with this parcel.` (1 point per whole $1 paid for items, not shipping or tax) and the history shows `Earned`. [34 section 12 LP2, CP-D43]
- [ ] **T280** Daily check-in: click `Check in` -> toast `+5 points. Day 1 of your streak.`, button `Checked in`, day 1 dot filled, history `Daily check-in +5 pts`; a double click gives one check-in; reload the next day -> day 2. Day 7 in a row gives 55. A missed day starts again at 1. The day follows the buyer's time zone in notification settings. [34 section 12 CI1, CP-D46, CP-D52]
- [ ] **T281** Expiring points: with a batch expiring within 30 days -> `X points expire on <date>` on `/account/points` and in the checkout points box; 14 days before, one email `X Shopnetic points expire on <date>`; turning off `Points about to expire` in notification settings stops the email. After the date the nightly job removes them (`Expired`). [34 section 12 EX1, EX2, CP-D53]
- [ ] **T282** States: `/account/points` with a slow API -> skeleton; a 500 -> `We couldn't load your points. Please try again.` + `Try again`; offline -> `You are offline. Reconnect to see your points.`; at `390px` no sideways scroll and the order links are easy to tap. [34 section 12]

### R7. Open-list cleanup (2026-12-01)

- [ ] **T287** Account page: `/en/account` as buyer@ -> the `Your orders` card shows the latest order number (link), its status badge, `Placed <date> · <total>` and `View all orders`; a buyer with no orders sees `No orders yet.` and `Start shopping`. The old text `once checkout opens` is gone. [04 5b.4]
- [ ] **T288** Phone checkout bar: at `390px` go through checkout -> the bottom bar button reads `Continue to payment` on the delivery step and `Continue to review` on the payment step (no plain `Payment` / `Review`). [12, 40 section 5]
- [ ] **T289** Dark overlay: in dark mode add an item to the cart -> the page behind the mini-cart is dimmed dark (not a pale haze); the same for any dialog and the phone menu. Light mode looks as before. [40]
- [ ] **T290** Sign in with the browser's saved password (autofill) on any page with the header search -> no red `1 issue` / TypeError in dev; `/` and `Ctrl+K` still jump to the search box. [04 1.x]

### R8. Suspended and banned buyers (plan/43 BM1, BM2)

Set up in admin first (`/buyers`, see `plan/Manual_UI_tests.txt` section 10). Put each account back to Active afterwards.

- [ ] **T294** Suspended buyer: admin suspends buyer@ -> any open storefront tab is signed out within a minute; sign in again -> `Your account is suspended. Contact Shopnetic support if you think this is a mistake.`; email `Your Shopnetic account is suspended` arrives (Mailpit) with the note if one was typed, never the staff reason. Reinstate -> sign-in works, email `…active again`. (Checked by Claude on review 2026-12-01: sign-in message, suspend email with the note and without the reason, reinstate email. Still to run: the open tab signed out within a minute) [43 BM-D8, BM-D9]
- [ ] **T295** Banned buyer (Super Admin): same as T294 with `Your account is closed. …` and the closed / open-again emails. [43 BM-D1]
- [ ] **T296** Seller account blocked as a buyer: suspend seller@ in `/buyers` -> seller@ stays signed in on the storefront and in the seller portal; `/checkout` says `You can't buy with this account right now. …`; Check in, write a review, ask a question and report a product all show `You can't do this with your account right now. …`; order pages and the cart still open. (Checked by Claude on review 2026-12-01: seller portal still works, check-in message, checkout refused. Still to run: review, question and report messages) [43 BM-D7]

### R9. Anonymized buyer (plan/43 BM3a)

Use a throwaway buyer you registered for this; anonymize cannot be undone (`plan/Manual_UI_tests.txt` section 11).

- [ ] **T307** After the admin anonymizes the throwaway buyer: its open storefront tab is signed out within a minute; signing in with the old email and password says the email or password is wrong; a review or question it wrote still shows on the PDP, by `Former customer`. [43 BM-D3]

### R10. Delete my account (plan/43 BM3b)

Use a throwaway buyer (register one); after T311 the account is gone for good. Mailpit shows the emails.

- [ ] **T308** `/account` -> "Delete your account" -> Delete my account: the dialog says 7 days, what is deleted and kept; Delete with empty fields -> `Enter your password.` and `Type DELETE in capital letters.`; a wrong password -> `That password is not right.` and you stay signed in; right password + `DELETE` (double click sends once) -> page `Your account will be deleted` with the date 7 days ahead, header signed out; email `Your Shopnetic account will be deleted on <date>`. As seller@ the same steps say `This account owns a shop…` (do not finish on seller@). (Checked by Claude on review 2026-12-02: the dialog text, both empty-field messages, a wrong password, and the right password leading to the page, the date and the email all pass. Still to run: the seller@ refusal and the double click (unit test only)) [43 BM-D4]
- [ ] **T309** Sign in with that account -> `Keep your account?` with the date; Go back -> the sign-in form again, still signed out; a wrong password -> `That email and password don't match.`; right password -> Sign in and keep my account -> signed in, email `Your Shopnetic account will not be deleted`. (Checked by Claude on review 2026-12-02: the question with the date, Go back, and keep with the email all pass. Still to run: a wrong password on that form) [43 BM-D4]
- [ ] **T310** Offline (DevTools) on Delete my account and on "Sign in and keep my account" -> the connection message, nothing happens; at 390px the dialog and the question fit with no sideways scroll. [43 E3]
- [x] **T311** Request deletion again, then ask Claude to move `deletion_due_at` into the past on review (needs your OK) and run the `buyer-deletion` job: the account is anonymized, email `Your Shopnetic account is deleted` arrives at the old address, and signing in fails. With a parcel not delivered yet it waits instead and emails `…when your orders are finished` once. (Passed by Claude on review 2026-12-02. The waiting-for-parcel case is covered by the worker integration test only) [43 BM3b]

### R11. Seller rating (plan/43 BM4)

Needs a buyer with delivered parcels from one seller; Claude can set up the data on review with your OK. Ratings count only verified-purchase reviews of the last 12 months.

- [x] **T313** A shop with under 3 ratings: shop header shows `New seller`; its PDP "Sold by" row shows `<seller> · New seller`. (Passed by Claude on review 2026-12-02) [43 BM-D6]
- [x] **T314** A shop with 3 or more ratings: header shows e.g. `4.3 ★ (3 ratings)`; PDP "Sold by" shows `<seller> · 4.3 ★`, also under "other offers"; a screen reader reads `Seller rating 4.3 out of 5 from 3 ratings`. (Passed by Claude on review 2026-12-02: Apex Sellers `4.0 ★ (3 ratings)`, PDP `Apex Sellers · 4.0 ★`, other offer `· New seller`; the third rating was a DB row) [43 BM-D6]
- [x] **T315** Write a new verified review for that seller -> the rating and count change right away in the database; the PDP shows it within 1 minute and the shop page within 5 (page cache, same as product ratings); hide the review in the admin -> they change back the same way. (Passed by Claude on review 2026-12-02: 2 real reviews by buyer@, hide -> 3.50 from 2, publish -> 4.00 from 3, right away in the database) [43 D2]

### R12. Card payments with Stripe (plan/44 S1, S2)

Review must run with `PAYMENT_PROVIDER=stripe` and test keys (it does since S1). Use the Stripe test cards listed at the end of this file (never a real card). Steps for the seller, admin and delivery side are in `plan/Manual_UI_tests.txt` section 14 (T323–T329). Most of these were checked by Claude on review 2026-12-01..04 (reports in `tmp/_backups/claude-20261207-081834-pre-clean.txt`); run them yourself to confirm.

- [ ] **T317** As buyer@, one item -> checkout step 3: the card form shows cards only (no Apple Pay, Google Pay or Link) and matches light/dark mode; 4242 -> order placed and confirmation page; the Stripe dashboard (review's sandbox) shows one uncaptured payment of the parcel total. [44 A1]
- [ ] **T318** Items from two sellers -> the note about one hold per seller shows; place with 4242 -> two parcels, and two uncaptured payments in Stripe with the two parcel totals. [44 A2]
- [ ] **T319** Card 4000 0025 0000 3155 -> the bank confirmation window (once per parcel); Complete -> placed. Again with Fail -> "Your bank did not confirm the payment…", no order, the cart still has the items; retry with 4242 works. [44 A3]
- [ ] **T320** Cards …9995 (insufficient funds) and …0002 (declined) -> the decline message, no order, the items are still buyable (stock not held). [44 A4]
- [ ] **T321** Tick "Save this card" and place with 4242 -> `/account/payment-methods` lists it; the next checkout picks it by default and hides the card form until "Use a new card"; pay with it -> placed. Remove it on `/account/payment-methods` (confirm, spinner) -> gone there and at checkout. [44 B1–B3]
- [ ] **T322** Double click Place order -> one order. DevTools offline on Place order -> the offline message, nothing placed. At 390px the payment step has no sideways scroll. [44 F1, F2]

### R13. Returns, replacements and the wallet (plan/47 RT1–RT5)

Use buyer@ with card and cash on delivery parcels delivered within 14 days (Claude can set up data on review with your OK). Seller, admin and delivery steps are in `plan/Manual_UI_tests.txt` section 19 (T396–T407, T412–T413, T422–T428).

- [ ] **T386** Delivered parcel inside 14 days -> "Return or replace items"; choose an item, reason, note, photo (seller-fault reason without a photo -> message under photos) -> preview shows the $4.99 pickup deduction for changed mind, none for seller fault -> Submit -> return page with number, timeline and the 6-digit code; the email has no code. [47 B1–B5, B7]
- [ ] **T387** Cancel the return before pickup -> Cancelled; ask again works inside the window. A parcel on its way, older than 14 days or with an open dispute has no button. [47 B1, B6]
- [ ] **T388** After the seller accepts a card return -> return page "Refunded" with the amounts; refund email with the credit note. Cash on delivery return -> "Refunded to your Shopnetic wallet"; `/account/wallet` shows the entry with a link to the return. [47 D1, E1]
- [ ] **T389** Replacement: seller-fault reason with Replace (item in stock) -> after the seller accepts, return page "Replacement" box and the order page shows a second parcel with a "Replacement" badge, nothing to pay; delivered with its own code, no cash asked. Out of stock at accept -> return "Refunded" and an email "refund instead of a replacement". [47 F1, F5, F6]
- [ ] **T390** Return the replacement item -> only Refund is offered; refund equals what you paid for the original item. [47 F7]
- [ ] **T391** Seller rejects -> return page shows the seller's result and note, box "Do you disagree with the seller?" with the last day and "N days left"; Ask Shopnetic to review -> message under 10 characters refused; Send -> "Under review" box; the button never sends twice. [47 F2, F8]
- [ ] **T392** No review asked for 7 days (Claude can move the deadline on review) -> "The rejected items will come back to you"; once the driver has them the code shows; after hand-over the return reads Closed. [47 F2, F10]
- [ ] **T393** Shopnetic decides: Grant refund -> return Refunded and email "decided in your favour"; Deny claim -> Sending back and email "agree with the seller". [47 F3]
- [ ] **T394** Dispute dialog on a delivered card parcel: reason shows only "Item not received", with "Return or replace items" linking to the return form. [47 F4]
- [ ] **T395** Resiliency: slow API -> skeleton on the return page; 500 on Send for review -> error, your message kept; offline -> offline message, nothing sent; 390 px return form and return page usable, no sideways scroll. [47 H1–H3, H5]
- [ ] **T408** The seller cancels a replacement parcel -> return page Refunded with the Refund box: "Refund total" and "We added $… to your Shopnetic wallet" (cash order); email "was cancelled, so we refund you instead". [47 F6b]
- [ ] **T409** Return form: Add photo -> the chip shows the photo's own name (e.g. damage.jpg). [47 F5b]
- [ ] **T410** Cash order partly paid with the wallet -> order page "please have exactly $X ready" with X = total minus the wallet part; summary "To pay in cash $X". [47 E10]
- [ ] **T411** Cash order the wallet pays in full -> "Paid with your Shopnetic wallet: you have nothing to pay" and, after pickup, a delivery code; the "on its way" email asks for the code; after delivery "Paid with your Shopnetic wallet." [47 E11]
- [ ] **T414** Checkout with a wallet balance: turn on "Use wallet balance ($X)" -> summary shows "Paid with wallet" and "Left to pay"; the card is asked only for the rest; the invoice shows both parts. Return part of it later -> the refund splits card and wallet pro rata and the email names both. [47 E2]
- [ ] **T415** Wallet pays the whole order -> payment step says "No card is needed", no saved cards and no card field; Place works without a card; invoice after pickup. [47 E3, E9]
- [ ] **T416** Ask a cash-out in a second tab while on checkout, then Place -> "your wallet balance changed" banner in view, nothing spent. [47 E4, E9]
- [ ] **T417** Order and confirmation page of a part-wallet order: "Card and Shopnetic wallet", "Paid with wallet −$X", "Paid by card $Y"; same lines in the email. Cancel it before pickup -> dialog, note and email say the wallet part went back and the card is not charged; wallet page shows "Given back". [47 E5, E8]
- [ ] **T418** `/account/wallet` cash-out: whole balance or another amount; under $1.00, over the balance and "12.345" refused -> status line, form hidden. After staff mark it paid -> balance 0, email and bell; cancelled by staff -> the reason shows, balance unchanged. [47 E6]
- [ ] **T419** Points: return part of an order paid partly with points -> the right points come back (points history). [47 D5]
- [ ] **T420** Replace with the item out of stock when the seller accepts -> return page "Refunded" with "Out of stock: refunded instead" in the timeline; email "refund instead of a replacement"; no second parcel. [47 F5]
- [ ] **T421** Errors have their own words: 500 on "Send for review" -> "Could not send your request for review"; 500 on "Cancel return" -> "Could not cancel this return"; the return stays as it was. [47 H2]

### R14. Messages with sellers (plan/48 MS1–MS4)

Seller and admin rows: `plan/Manual_UI_tests.txt` section 20 (T429–T442).

- [ ] **T443** Product page -> "Message seller" (button text readable, no raw keys) -> write a question -> Messages opens with the product card. Signed out -> sign in first. [48 B]
- [ ] **T444** Order page -> "Message seller" on a parcel -> one conversation per parcel, with the order number; send text, a photo and a PDF. [48 A]
- [ ] **T445** Write a phone number, an email or a WhatsApp handle -> refused with its own message, your text stays. [48 A]
- [ ] **T446** The seller answers -> appears without reload, "typing…" and "Seen" work, the bell shows one row per conversation; Mute stops the bell. [48 C]
- [ ] **T447** Report a seller message -> reason and optional note -> "Thank you. Our team will look at this message."; offline -> message under the form, note kept. [48 D1, F6]
- [ ] **T448** Ask for a return -> a "Return requested" line in that order's conversation; "View return" opens the return page. After the seller checks it, each item shows its result. [48 D4, D11]
- [ ] **T449** Staff locks the conversation or restricts you -> you can read but not send, with a clear message; no staff note is shown. [48 D1, D2]
- [ ] **T450** 390 px and dark mode: list and conversation readable, buttons easy to tap, no sideways scroll. Slow API -> skeletons. [48 F1, F4]
- [ ] **T456** Product card in the conversation -> this seller's price, the picture shows, a click opens the product page. [48 B1]
- [ ] **T457** "Sizes 28 30 32 34 available?" -> sent, not refused as a phone number. [48 A4]
- [ ] **T458** Long conversation -> opens at the newest message; scroll up loads older ones; a new message does not move you. Add 5 files or open the phone keyboard -> the newest message stays in view. [48 A7]
- [ ] **T459** Send a photo -> it shows on both sides. A 12 MB file, a .zip and a 6th file -> each refused with its own message. [48 A3]

### R15. Campaigns and slots (plan/49 CM2–CM4)

Seller and admin rows: `plan/Manual_UI_tests.txt` section 21 (T460–T484).

- [ ] **T485** Campaign live -> product page, search card, shop page and cart show the campaign price, the old price struck through and the badge. [49 C1]
- [ ] **T486** Keep a product page open while another buyer takes the last deal unit -> within seconds the normal price and "Sold out at deal price", no reload. [49 C1a]
- [ ] **T487** A coupon without "also on sale items" does not apply to the campaign item, one with it does; points apply; a lower volume price wins. [49 C3]
- [ ] **T488** Flash, last unit: two buyers check out at once -> one gets it, the other sees the normal price. Limit 2 -> a third unit is refused with a message. [49 C4]
- [ ] **T489** Cancel a parcel before pickup while the sale is live -> a sold-out offer is on sale again. [49 C5]
- [ ] **T490** 3 in the cart, 1 left at the deal price -> "Only 1 left at the deal price"; checkout blocked until you take 1. [49 C7]
- [ ] **T491** Deal sold out between Delivery and review -> old and new total are shown and "Place your order" works at the normal price. [49 C7a]
- [ ] **T492** Limit 3, 2 bought -> 2 in the cart says "You can buy 1 at the deal price". Cancel the first parcel -> 2 are allowed. [49 C7b]
- [ ] **T493** Checkout step 4: campaign price with the old price struck through, no second "Discount" row for it. [49 C7c]
- [ ] **T494** After a campaign at $15.00, a new one within 30 days uses $15.00 as the lowest price; a raised normal price does not change the campaign price. [49 C8, C9]
- [ ] **T495** `/campaigns/<name>`: banner, countdown, category filter, sort. Ended -> "This sale has ended" with links. Scheduled -> "Starts in …" without products. Draft or cancelled -> not found page. [49 D1, D1a]
- [ ] **T496** Countdown reaches 0 -> the product page shows the normal price by itself, cards say "Ended". [49 D2]
- [ ] **T497** Flash with 50 units, 10 sold -> "20 % claimed" on product page, landing page and cart; sold out -> the card moves to the end. [49 D2a]
- [ ] **T498** "Remind me" as a guest -> sign in, then back on the page; signed in -> "Reminder set", also after a reload; press again -> removed. [49 D3]
- [ ] **T499** At the start -> one bell within about 2 minutes (a push if allowed); its link opens the campaign page. With push off in the settings only the bell. Landing page left open -> products appear, and at the end "This sale has ended", without a reload. [49 D3a–D3c]
- [ ] **T500** Home hero with 3 pictures: arrows, dots, swipe and arrow keys work, nothing moves by itself; a campaign picture has the countdown. One picture -> no arrows. None -> the normal home page. [49 E1, E1a]
- [ ] **T501** Curated rails stand above "Trending Now", in the admin's order; an item that ended is gone within a minute. [49 E1, E2]
- [ ] **T502** Category banner: shows on the category and its sub-categories; a sub-category with its own shows that one; not on page 2 or with a filter; on the page it points to it is a picture without a link. [49 E2]
- [ ] **T503** Search a Featured keyword (also in capitals or with a space after it) -> up to 4 cards labelled "Featured" above the same results. Another word, page 2, another sort or a filter -> no row. [49 E3, E3a]
- [ ] **T504** Slots API slow or failing -> home, category and search show the normal page, no error, no empty space. [49 E6]
- [ ] **T505** 390 px and dark mode: landing page, badges, countdown, hero and Featured row fit, the phone picture shows, no sideways scroll. [49 F5]

### R16. Digital goods (plan/51 DG1–DG5)

Seller and admin rows: `plan/Manual_UI_tests.txt` section 30 (T580–T595).

- [x] **T596** (Passed by Claude on review 2026-12-22.) Search with "Digital only" -> only downloads and keys, each card with "Instant download" or "Licence key"; remove the chip -> all again; paging keeps the filter. [51 A6]
- [x] **T597** (Passed by Claude on review 2026-12-22.) Digital product page: the badge, "Instant, in My downloads once paid", "Refund if not used, within 14 days"; no shipping time, returns rule, Condition or free-shipping code. A physical page is unchanged. [51 A7]
- [x] **T598** (Passed by Claude on review 2026-12-22.) E-book only -> no delivery step, no shipping, billing address asked, no cash on delivery; after paying "Ready to download" and an email with a link. [51 B1]
- [x] **T599** (Passed by Claude on review 2026-12-22.) Shirt and e-book of one seller -> one checkout and payment; the e-book is ready at once, the shirt "To confirm". [51 B2]
- [x] **T600** (Passed by Claude on review 2026-12-22.) Seller code, spend tier, points and wallet on a mixed cart -> the order total equals both parts to the cent. [51 B3]
- [x] **T601** (Passed by Claude on review 2026-12-22.) Card that needs the bank check -> checked once, then the holds; check refused -> nothing charged, the cart stays. [51 B4]
- [x] **T602** (Passed by Claude on review 2026-12-22.) Two buyers take the last key at the same time -> one gets it, the other sees "Out of stock". [51 B5]
- [x] **T603** (Passed by Claude on review 2026-12-22.) Address outside our zones: the e-book can be bought, the shirt cannot. [51 B6]
- [x] **T604** (Passed by Claude on review 2026-12-22.) Owning the file already -> "You already own this" with a link. [51 B7]
- [x] **T605** (Passed by Claude on review 2026-12-22.) Cart with an e-book only -> "Digital items: no shipping", summary shipping "None, digital items only"; mixed cart -> shipping for the shirt only. [51 B8]
- [x] **T606** (Passed by Claude on review 2026-12-22.) Digital-only checkout steps: 1. Billing Address, 2. Payment Method, 3. Review; a mixed order lists the physical part first. [51 B9]
- [x] **T607** Download -> counter 10 to 9; again within 5 minutes -> still 9; after 10 -> message and "Ask the seller". [51 C1] (Passed by Claude on review 2026-12-23, SN-261223-4KSWSG: 10 to 9, again at once still 9; the limit at 10 by the automated test.)
- [x] **T608** "Show key" asks once ("no refund after this"), then shows the key with Copy; it can be read again later. [51 C2] (Passed by Claude on review 2026-12-23 on SN-261222-7MD37Q: one confirm, key with Copy ("Copied") and Hide key, read again later without a confirm. Small finding: Refund and its date stayed on the card until a reload; fixed in fed70449 and checked on review on SN-261223-2HY0DP: Refund and the date go at once.)
- [x] **T609** Another buyer, a guest or an old link -> no file. [51 C3] (Passed by Claude on review 2026-12-23: guest link request 401, old link 403; another buyer by the automated test.)
- [x] **T610** (Passed by Claude on review 2026-12-22.) 30 days before a file's year ends -> one bell and one email; at the end the item shows "Download period over", no download; a key can still be read. [51 C4, D9]
- [x] **T611** Seller suspended or product removed -> the buyer can still download. [51 C5] (Automated test added 2026-12-23: seller suspended, product archived, the buyer still downloads and sees the key; not done on review on purpose.)
- [x] **T612** Order page: a digital part and an all-digital order read "Ready" (never "Delivered"), with its files and keys and a link to My downloads; no steps, parcel history, delivery date, code or Return; "Open A-to-Z Dispute" stays (D8). Confirmation page wording for digital and all-digital orders. [51 C6] (Passed by Claude on review 2026-12-23 after fed70449: SN-261223-2HY0DP header "Ready", no "Delivered", no "Parcel history", A-to-Z there; confirmation wording passed.)
- [ ] **T613** Declined charge after the hold -> "Payment not completed. You were not charged."; one email; the physical part unchanged. [51 C7] (Not possible on review: a Stripe test capture right after a good hold does not decline. Covered by the DG-T12 integration test and the storefront "Payment not completed" test.)
- [x] **T614** Payment step note: digital only -> charged right after placing; mixed -> also "each parcel is charged when it leaves the seller". [51 C8] (Passed by Claude on review 2026-12-23: digital only "…charged right after you place the order, so you can download them at once"; mixed cart "…Each parcel is charged when it leaves the seller." No order placed, cart put back.)
- [x] **T615** (Passed by Claude on review 2026-12-22.) Unused item -> "Refund" -> money back at once, access ended, credit note in the email; the physical part unchanged. [51 D1]
- [x] **T616** (Passed by Claude on review 2026-12-22.) After a download or a shown key -> no "Refund"; "Report a problem" opens a case (staff decide it: Manual_UI_tests T588). [51 D2]
- [x] **T617** (Passed by Claude on review 2026-12-22.) Refund and first use at the same moment -> only one succeeds. [51 D3]
- [x] **T618** (Passed by Claude on review 2026-12-22.) A refunded unused key is sold to the next buyer; a shown key never. [51 D6]
- [x] **T619** (Passed by Claude on review 2026-12-22.) "Refund" asks first ("Keep it" sends nothing); a double click sends one request. [51 D7]
- [x] **T620** (Passed by Claude on review 2026-12-22.) The A-to-Z dialog of a digital part says "Faulty, not working or not as described" and links to My downloads. [51 D8]
- [x] **T621** Slow API -> skeletons on My downloads, files and keys; the counter never shows 0 while loading. [51 F1] (Passed by Claude on review 2026-12-23 for the page load: 3 s delay, two skeleton cards, no counter shown; action spinners not checked, they would really run.)
- [x] **T622** 500 or malformed answer on download, show key and refund -> message with Try again; no download counted. [51 F2] (Show key and Refund passed by Claude on review 2026-12-23 with envelope, malformed and empty bodies: one request per double click, "Something went wrong. Please try again." in the dialog, nothing changed; Download not checked, no live file for the seeded buyer.) Download passed by Claude on review 2026-12-23 (SN-261223-4KSWSG, 500 envelope): one request per double click, "Something went wrong. Please try again.", still 9 downloads left, nothing counted.
- [x] **T623** Offline -> offline message, Refund off; double click on Refund, Show key and Download -> one request. [51 F3] (Passed by Claude on review 2026-12-23 after the fix de92fc17: offline line above the list and in an open Refund dialog, Refund and Show key off, line gone when back online; one request per double click from the F2 runs.)
- [x] **T624** (Passed by Claude on review 2026-12-22.) 390 px and dark mode: My downloads and the key dialog fit, no sideways scroll. Slow hold -> "Place your order" off until the hold is back. [51 F5, F6]

### R17. Recommendations v1 (plan/52 RC0–RC5)

RC0 rows (capture and privacy), then RC2 (home Trending) and RC3 (rails on the product page, cart, confirmation, empty states, category and search) and RC4 (home and Orders), then RC5 (admin Suggestions page, T652–T658).

- [x] **T625** (Passed by Claude on review 2026-12-23; leaving before 2 seconds by unit test.) Open a product page and stay 2 seconds -> one view is stored (Claude checks the database); reload within 30 minutes -> no second view; leave before 2 seconds -> none. [52 C1]
- [x] **T626** (Passed by Claude on review 2026-12-23.) As a guest open 3 products, then sign in -> the 3 views belong to the account. Sign out -> the browser gets a new, empty history. [52 C2, RC-T42]
- [x] **T627** (Passed by Claude on review 2026-12-23.) Account -> "Privacy and suggestions": turn "Personalised suggestions" off -> "off" toast; new product views are not stored; on again -> stored again. Double click on the switch = one request. [52 C3]
- [x] **T628** (Passed by Claude on review 2026-12-23; the failed clear by unit test.) "Clear my history" -> asks once ("Clear your history?"), then "Your history is cleared."; the account's views and searches are gone; a failed clear keeps the dialog with the error. [52 C4]
- [x] **T629** (Passed by Claude on review 2026-12-23.) Footer "Suggestions and your history" -> the page explains what is kept, for how long and who sees it; a guest can switch it off for this browser. [52 C5]
- [x] **T630** (Passed by Claude on review 2026-12-23.) Search "running shoes" -> one search row; an email address or a card number typed in the search is never stored. [52 RC-P13]
- [ ] **T631** (Offline part passed by Claude on review 2026-12-23, simulated in the page; real DevTools offline and a failing `/api/events` on a product page still to do.) Offline on "Privacy and suggestions" -> the offline line, the switch and "Clear my history" are off. Product pages still work when `/api/events` fails. [52 F3]
- [x] **T632** (Passed by Claude on review 2026-12-23, API: Trending equals the 7-day sales list.) Home as a guest -> "Trending Now" shows the best sellers of the last 7 days (units sold, refunds taken off), not the products with the most sellers; with fewer than 4 sold it shows the newest. [52 D2, RC-T60]
- [x] **T633** (Passed by Claude on review 2026-12-23 with temporary pairs; offline by unit test.) Product page of a product whose co-purchases have 2+ buyers -> "Frequently bought together" under the details, with "This item and <title>" and the price for both; "Add both to cart" adds both (header count +2, one request each, double click = one add each). Offline -> the offline line, nothing sent. [52 A1, F5, RC-T70]
- [x] **T634** (Passed by Claude on review 2026-12-23: no box or heading without pairs.) Product page with no co-purchases -> no "Frequently bought together" box; "Customers also bought" uses its fallback; with nothing at all there is no empty box or heading. [52 A2]
- [x] **T635** (Passed by Claude on review 2026-12-23.) "More from <seller>" shows only that seller's cards (the seller on each card), never the page's product; an out-of-stock or staff-hidden product never shows. [52 A4, RC-T66]
- [x] **T636** (Passed by Claude on review 2026-12-23; 390 px in a 390 px frame.) "Compare with similar items": this product first ("This item"), up to 4 columns, price, rating, delivery (guest "Varies by address", signed in the zone days, downloads "Instant download") and attributes; at 390 px only the table scrolls sideways. [52 A5, RC-T27]
- [ ] **T637** (Passed by Claude on review 2026-12-23: no rail where the category has 2 best sellers; seller cap seen in the cart rail.) "Best sellers in <category>" replaces "More in <category>"; a category with fewer than 4 best sellers uses its parent's, else no rail. No product twice on the page; at most 3 cards of one seller in a rail (not "More from <seller>"). [52 A6, A7, RC-T73]
- [x] **T638** (Passed by Claude on review 2026-12-23; another device of the account checked through the storefront API with RC-T75.) View 3 products, then open a fourth -> "Recently viewed" at the bottom lists the 3, newest first, not the current one and not a card already shown above; signed in, another browser of the account shows the same. [52 A8, C2]
- [x] **T639** (Passed by Claude on review 2026-12-23 with temporary pairs.) Cart with items -> "You may also like" under the lines never shows a cart item; "Add to cart" on a card adds it, the cart shows the line and the card leaves the rail; double click = one add. [52 B1, RC-T71]
- [x] **T640** (Passed by Claude on review 2026-12-23 with temporary pairs.) Order confirmation of an order with known pairs -> "Buyers of these items also got" at the bottom; without pairs, or another buyer's order number, nothing. [52 B2]
- [ ] **T641** (Search and 404 passed by Claude on review 2026-12-23; empty cart by unit test.) Empty cart, a search with no results and an unknown URL (404) -> "Popular right now" under the message. [52 B3]
- [ ] **T642** (Absence passed on review 2026-12-23; no category has 4 best sellers yet, the rail itself is still to see.) Category page 1 with no filters -> "Best sellers in <category>" above the grid, below the curated banner; with a filter or on page 2 it is not there. [52 B4, RC-T69]
- [ ] **T643** (Absence passed on review 2026-12-23; no search-term rows yet, the rail itself is still to see.) Search with words, page 1 -> "People who searched this also bought" after the first 12 results (once 3 buyers searched and bought); page 2 or no words -> not there. [52 B5, RC-T74]
- [x] **T644** (Passed by Claude on review 2026-12-23.) A rail half on screen for 1 second -> one rail impression (Claude checks the database); scrolling it away and back -> still one. Opening a card -> one click, and that product page's view counts as "from a rail" with the rail's name. [52 C1, RC-T35, RC-T72]
- [ ] **T645** Slow `/reco/v1/rails` (`DEV_RESPONSE_DELAY_MS`) -> the product page is usable at once, rail skeletons below; a 500, malformed or empty answer -> no rails, no error box, the page works. [52 F1, F2]
- [ ] **T646** (Partly passed by Claude on review 2026-12-23: band position and order with Recently viewed and New in your categories; the other four rails have too few products on review.) Signed-in buyer with history -> home shows, below the curated rails and above New arrivals / Deals / Trending: Recently viewed, Inspired by your browsing, Buy again, Deals for you, New in your categories, Popular near you (those with at least 4 products), in that order. [52 D1, RC-T76]
- [x] **T647** (Passed by Claude on review 2026-12-23; guest through the storefront API.) Guest with no history -> no personal band, no skeleton; Trending shows the best sellers of the last 7 days. "Personalised suggestions" off -> the personal band is gone, the general rails stay. [52 D2, C3]
- [ ] **T648** (No curated rails on review; unit test only.) A product in a curated home rail never shows again in the personal band or in New arrivals / Deals / Trending. [52 D5, RC-T77]
- [ ] **T649** (Not shown on review: fewer than 4 qualifying products; rules by RC2 integration tests.) "Buy again" (home and the top of Account -> Orders) never shows a download or key still owned, nor a product of a "one-time" category; "Add to cart" on a card adds it once. [52 D3, RC-T30]
- [x] **T650** (Passed by Claude on review 2026-12-23; "no longer available" and offline by unit test.) Order page: each item of a physical parcel has "Buy again" -> adds one of the same offer (double click = one add); an item no longer sold says "This item is no longer available."; offline -> the offline line, nothing sent; download/key items have no button. [52 D3, RC-T79, RC-T80]
- [ ] **T651** "Popular near you" follows the default address's state (else the last order's); no address and no order -> not shown. [52 D4]
- [x] **T652** (review 2026-12-23, with "More from this seller") Admin (seeded admin) > Suggestions: switch "Customers who bought this also bought" off -> on a product page with that rail it is gone at the next load; on again -> back; Audit log shows "reco.rail_switched" linking to Suggestions. [52 E1]
- [ ] **T653** Suggestions > Hidden products: hide a product shown in a rail with the note "ab" -> "Write 3 to 500 characters."; with "Recalled batch" -> it leaves every rail at the next load but stays in search; hide it again -> "This product is already hidden."; "Show again" -> back in the rail. The audit rows link to the product. [52 E2] Review 2026-12-23: empty form errors, hide (toast, row, note, who/when), `?target` pin, rail drop at next load, Show again (double click → one request) and audit rows pass; "ab", "already hidden" and "stays in search" not yet tried.
- [ ] **T654** Suggestions > Why is this suggested?: pick a product with rails -> each rail lists its steps ("in the list", "usable"), "Shown" or "Shown from …", and a reason per product; a switched-off rail says "Switched off"; a hidden product shows the banner. [52 E3] Review 2026-12-23: failed (raw key on a fallback step, parent step named the leaf category) → RC-T88 fix, check again.
- [x] **T655** (review 2026-12-23: the other change sent from the page's own session) Two tabs on Suggestions: switch a rail in tab 1, then the same rail in tab 2 -> "Someone else changed this switch. …" and the list reloads. [52 E4]
- [x] **T656** (review 2026-12-23; writes from Service Admin get 403) Service Admin: Suggestions opens, the lookup works, switches greyed out, no hide form, no "Show again". Delivery staff: no menu item, `/suggestions` is 404. [52 E5]
- [x] **T657** (review 2026-12-23) Run `reco:run -- --job=hourly` and `--job=nightly` -> both show under Last job runs with rows per kind. [52 E6]
- [ ] **T658** Admin Suggestions at 390 px and in dark mode: no sideways page scroll (the job table scrolls inside); `x-debug-fault: 500` on `/admin/v1/reco/*` -> each section shows its error with Try again; offline -> switches and Hide are off with the offline line. [52 F2, F4]

## Coverage

Plan rows checked: 206 (plan/04 + plan/12 + plan/40). Every row has at least one test above, except these, which are not manual:
- 8.9: SQL paging: integration tests only.
- 10.1: architecture rule (no route loading file); status codes covered by the 404 tests.

Same test under another number: 12-1.1 = 11.1, 12-2.1 = 10.9, 12-2.6 = 10.14.

Not built, so no test: wishlist and heart burst, card quick-add, trending searches on an empty field, forgot password /
change password, guest checkout, /en/account address book.
Carrier delivery, tracking and carrier returns (`50`): buyer tests are in `plan/Manual_UI_tests.txt` sections 22 to 29.
Sections O to Q follow `42` section 13, `35` and `15` section 5, not `04`.

Known open: speed (T with "KNOWN FAIL"), light plain 404 for /en/nope, dev-only script warning on in-app 404, screen reader 16.17 not run.

Outdated plan/04 wording (the tests above are right): 1.1 "Name" field, 2.1 "Signed in as", 5b.4 Orders "soon", 5b.7 "coming soon", 6b.5 "max 6",
7.11 disabled Add to Cart, 11.10 "Checkout opens soon", 15.9 "decline toast".

## Changelog

- 2026-12-23 — R17: T652, T655–T657 checked on review; T653 partial; T654 failed → RC-T88.
- 2026-12-23 — R17: T652–T658 RC5 admin Suggestions rows (`52` groups E, F).
- 2026-12-23 — R17: T646–T650 checked on review (T647, T650 passed; T646 partly; T648, T649 need data).
- 2026-12-23 — R17: T646–T651 RC4 home and Orders rows (`52` group D).
- 2026-12-23 — R17: T633–T644 checked on review (T633–T636, T639, T640, T644 passed; T637, T638, T641–T643 partly; T645 open).
- 2026-12-23 — R17: T633–T645 RC3 rails rows (`52` groups A–C, F1, F2).
- 2026-12-23 — R17: T632 home Trending from units sold (`52` RC2).
- 2026-12-23 — R17: T625–T630 checked on review; T631 offline part passed.
- 2026-12-23 — Section R17 (T625–T631): recommendations v1 RC0 rows (`52` group C, F3).
- 2026-12-23 — R16: C1–C3, C5, C6, C8, F1–F3 checked on review (T607–T612, T614, T621–T623 ticked; T613 rests on automated tests); digital goods Shipped (test mode).
- 2026-12-22 — Section R16 (T596–T624): digital goods (`51` DG1–DG5), with what Claude checked on review marked; seller and admin rows T580–T595 in `Manual_UI_tests.txt` section 30.
- 2026-12-14 — R13: T414–T421 added (wallet at checkout, cash-out, points, out of stock replacement, own error texts); staff money rows T422–T428 in `Manual_UI_tests.txt` section 19.
- 2026-12-14 — R13: T408–T411 added (replacement cancelled -> refund, photo names, cash plus wallet).
- 2026-12-14 — Section R13 (T386–T395): returns, replacements, escalation and send-back (`47` RT1–RT5). Seller, admin and delivery steps T396–T407 in `plan/Manual_UI_tests.txt` section 19.

- 2026-12-07 — R12 added: card payments with Stripe (T317–T322, plan/44 S1, S2).
- 2026-12-02 — R9–R11 moved up next to R8 (they were after Coverage); notes on what Claude checked on review in R8.
- 2026-12-02 — Section R11 (T313–T315): seller rating (plan/43 BM4). Checked on review the same day; T315 wording fixed for the page cache.
- 2026-12-02 — Section R10 (T308–T311): delete my account (plan/43 BM3b).
- 2026-12-02 — R10 checked on review: T311 passed; T308 and T309 partly checked (notes on each). Two fixes: the dialog text did not reach the browser, and an old error stayed after a new try.
- 2026-12-02 — Section R9 (T307): anonymized buyer (plan/43 BM3a).
- 2026-12-01 — Section R8 (T294–T296): suspended, banned and blocked seller accounts (plan/43 BM1, BM2).
- 2026-12-01 — Section R7 (T287–T290): latest order on the account page, phone checkout bar text, dark overlay, autofill search crash.
- 2026-12-01 — Section R6 (T276–T282): loyalty points, check-in and expiry (C6a, C6b).
- 2026-12-01 — Section R4 (T261–T264): buy X, get Y (C4).
- 2026-12-01 — Section R5 (T269–T271): seller volume prices (C5).
- 2026-11-30 — Section R3 (T254–T257): automatic spend tiers (C3).
- 2026-11-27 — Section R2 (T246–T249): free-shipping codes (C2).
- 2026-11-27 — Batch C1b: Added Section R (T237–T240: public coupon badges, checkout promo apply/stack/remove, error & placement guards, 390px & offline/500 resiliency). Seller & Admin coupon manual tests (T241–T245) added to `plan/Manual_UI_tests.txt`.
- 2026-11-27 — Added Section P (T202–T210: reviews, Q&A, reports, disputes) and Q (T211–T219: live pages, preferences, Web Push, quiet hours, bell, case emails, errors). T200–T201 moved to `plan/Manual_UI_tests.txt` (seller/admin). Coverage note updated: reviews and order cancel are built.
- 2026-11-26 — Batch OL-10: Added Section O (T196–T201) covering order detail/cancel, COD checkout, buyer/seller notification bells, seller balance, and admin deliveries/ledger.
- 2026-11-24 — Batch OL-1b: T59 shipping rate and free threshold ($4.99 flat, free over $50.00) align with the platform shipping price configured in orders.platform_shipping and managed by admins.
- 2026-11-24 — Created from the manual test list in `plan/Manual_UI_tests.txt`: 187 tests covering all storefront rows of `04`, `12` and `40`. Owner passed T136 and T145 on a phone.
