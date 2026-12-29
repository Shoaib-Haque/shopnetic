# 26 — Catalog: Options, Variants, Stock, Media & Brands

Status: DRAFT
Related: `07-data-model.md`, `11-search-and-catalog.md`, `05-features-seller.md`, `06-features-admin.md`, `25-database-conventions.md`

**Build progress:** built so far — `brand` (+ `brand_alias`, section 6); the global
`option_type` / `option_value` catalog (section 3); `value_set` (+ `value_set_item`,
section 2.1); `category_option` (section 2.1) as an upsert at
`PUT /admin/v1/categories/:categoryId/options/:optionTypeId`; `product`
(+ `product_option`, `product_option_value`, `variant`, `variant_option_value`,
section 2.2–2.3) — admin CRUD at `/admin/v1/products`, `…/:id/options/:optionTypeId`
(+ `/values`), `…/:id/variants`; **`media_asset` + `media_option_tag` (section 5)**
for `product` owners — `/admin/v1/products/:productId/media`, `/admin/v1/media/:id`
(+ `…/tags/:optionTypeId`), one tag per axis per asset, reordering, and cover photo
semantics; and **`offer` / `stock` / `warehouse` / `buybox` (section 1, section 7)**
for admin inspection, offer lifecycle management, multi-warehouse stock allocations,
and live Buy-Box winner competition — `/admin/v1/offers`, `…/:id/restore`,
`…/variants/:variantId/buybox`, `/admin/v1/stock/levels`, `/admin/v1/warehouses`.
Admin CRUD also at `/admin/v1/brands`, `/admin/v1/option-types`, `/admin/v1/value-sets`.
`data_type` ships as `select|text|number|bool|swatch` (`select` in place of this doc's `enum`).
Variant selections are immutable and cover exactly the `is_variant_axis` product
options; `combo_signature` blocks duplicate combinations.
**Deferred:** `brand_request` (section 6); seller-side self-service listings (`apps/seller`),
moderation queue for seller-proposed option types/values, per-category media rules (min/max,
aspect ratio) and render-time gallery resolution (section 5).
**Flagged from 2026 Master Architectural Blueprint (Missing in Current Implementation):**
Batch/lot/expiry tracking, FIFO/LIFO/FEFO inventory valuation, standardized continuous measurement
units & unit-price calculations, backorders/pre-orders, shadow draft versioning for live active
product updates, 3-tier update sensitivity classification, automated media transcoding pipelines (WebP/AVIF/HLS),
360-spin/3D assets, a formal product/fulfillment class taxonomy (physical vs. digital vs. service vs.
bundle), and pre-cart personalization attributes (see Section 9.1).

This is the hardest modeling problem in the platform. Reference screenshots:
`tmp/amazon/amazon_shirt_options.png` (Color + Size + pack qty), `tmp/amazon/amazon_iphone_options.png`
(Storage + Color + Carrier + Grade, with unavailable combos), `tmp/amazon/amazon_headphone_options.png`
(single Color + "see other options", 9 videos), `tmp/amazon/amazon_search.png` (facets),
`tmp/amazon/amazon_categories.png` (category tree).

**Yes, a relational DB handles all of this cleanly.** JSONB is used only for the
denormalized read model (PDP/search), never as the source of truth.

---

## 1. Vocabulary (use these words everywhere)

| Term | Definition | Example |
|------|------------|---------|
| **Option Type** | A named axis of choice, scoped to a category. | `Color`, `Size`, `Storage`, `Carrier`, `Grade` |
| **Option Value** | An allowed value of an Option Type. | `Red`, `Large`, `256GB`, `Verizon` |
| **Product** | The shared catalog concept (title, description, brand, category). | "Cotton King Crew Neck T‑Shirt" |
| **Product Option** | Which Option Types *this* product actually uses, and in what order. | This shirt uses `Color`, `Size`. That phone uses `Storage`, `Color`, `Carrier`. |
| **Variant (SKU)** | One concrete combination of one Option Value per Product Option. Also the "no options" degenerate case (exactly one variant). | shirt `{Color: Sport Grey, Size: Large}` |
| **Offer** | A *seller's* sellable instance of a Variant: price, stock, condition, handling time. | Seller A sells that shirt variant for $14.99, 40 in stock |
| **Buy‑box** | The default winning Offer shown for a Variant when multiple sellers offer it. | `11` section 7 |

Key separation: **Options/Variants are on the Product (shared). Price/Stock are on
the Offer (per seller).** Media can attach to either, and can be tagged to Option
Values (section 5).

### 1.1 Governance: seller-proposed entities, admin moderation

**Decided:** a seller may *propose* an addition to any of four shared catalog
entities — **Brand**, **Product** (a new base product), **Option Value** (on an
`open`/`hybrid` axis), and **Option Type** (a whole new axis) — and every one of
them goes through the same shape: **seller proposes → admin reviews → approve**
(merges into the canonical/shared table, visible to everyone) **or reject**
(with a reason; seller notified). Nothing a seller proposes reaches the shared
catalog un-reviewed.

- **Already designed pre-existing:** Product (`product.proposed_by_seller_id`,
  Q14, `22`) and Brand (`brand_request` table + moderation queue, section 6) —
  Brand's queue is designed but not yet built (see this doc's "Build progress"
  note at the top).
- **Newly decided (2026-09-25):** Option Value and Option Type now follow the
  identical shape — this resolves Q26 and Q34 (`22`) as far as the *policy*
  question goes ("can a seller propose one, and is admin the gate" — yes, for
  both). Neither has any endpoint, table, or seller UI built yet.
- **Deliberately excluded: Category.** Sellers never propose categories, full
  stop — the tree stays 100% admin-only (`06` Catalog governance). The taxonomy
  is too structural (drives nav, facets, and every `category_option` config) to
  open up the way a brand or option value can be.
- **Still open (implementation, not policy):** whether one generalized
  `catalog_request` table (an entity-type discriminator + payload column) backs
  all four proposal types, or each gets its own typed table the way
  `brand_request` already does. Left to whoever builds the Option
  Value/Option Type moderation queues — doesn't change the seller/admin-facing
  behavior either way.

---

## 2. How options get configured — three levels

### 2.1 Admin — category level (`category_option`)

Admin curates, per category, the catalog of Option Types and how they behave:

| Field | Meaning |
|-------|---------|
| `option_type_id` | e.g. `Size` |
| `applicability` | `required` \| `optional` \| `not_applicable` — is a seller *forced* to use this on products in this category? |
| `is_variant_axis` | Does choosing a value create a distinct Variant/SKU (Size on a shirt) vs. just a spec (`Impedance` on headphones — an attribute, not a buyable choice)? |
| `value_source` | `predefined` (admin fixes the list: sizes S–3XL) \| `open` (seller can add values, subject to normalization/moderation: color names) \| `hybrid` (predefined + seller-proposed) |
| `position` | Display order on the PDP option picker |
| `price_impact` | `true` if values on this axis commonly change price (drives seller UI to prompt per‑variant pricing) |
| `value_set_id` | For predefined/hybrid: the managed list of values (e.g. "Apparel sizes") |

- Option Types themselves are global (`option_type`), reusable across categories,
  with a `data_type` (`enum` / `text` / `number` / `bool` / `swatch` — swatch =
  has a color/image chip).
- Admin also manages **Attributes** (non-variant facts: `Fabric type`, `Form
  Factor`, `Origin`). Attributes and non-variant Option Types overlap — treat
  `is_variant_axis = false` entries as attributes.
- Changing category option config is **additive-only** in practice (`25` section 1.1):
  you can add an optional Option Type, or add values to an `open`/`hybrid` set;
  you cannot remove one that existing products/variants use — deprecate instead.
- **Built today vs. decided:** `value_source: open`/`hybrid` only changes whether
  a product's chosen values must also fall inside the category's curated
  `value_set` (`predefined` requires it; `open`/`hybrid` skip that filter). Every
  value, on every `value_source`, must still already exist as an admin-managed
  `option_value` row — `assertValuesAllowed` in
  `apps/api/src/catalog/product-option.service.ts` enforces this with no
  exception. The seller-proposes-a-value half of `open`/`hybrid` (and, for a
  whole new axis, Option Type itself) is now a **decided** design — see
  section 1.1 — but **not built**: no endpoint, no moderation queue, no seller
  UI (there's no seller UI at all yet).

### 2.2 Seller — product level (`product_option`)

When a seller creates/claims a Product, they pick from the category's Option
Types:

- **`required`** category options must be included. If the product genuinely has
  no variation on that axis, the seller picks the single applicable value
  (a shirt that only comes in one size → `Size: One Size`; a phone with one
  storage → `Storage: 128GB`). There is always a value; "no choice" = one value.
- **`optional`** category options: seller includes them or not.
  - Shirt A → includes `Color` + `Size` (8 colors × 6 sizes).
  - Shirt B → includes neither → the product has exactly **one** variant, no
    picker shown.
  - Phone X → `Storage` + `Color` + `Carrier`.
  - Phone Y → `Size` only.
- The seller sets the **order** of options on the PDP (`product_option.position`).
- `not_applicable` category options can't be added.

### 2.3 Seller — variant level

From the chosen Product Options and their selected values, the seller generates
variants:

- The system offers the **Cartesian product** of selected values
  (`Color{Grey,Black,Blue} × Size{S,M,L}` = 9 rows).
- The seller **prunes** combinations that don't exist ("no Blue in S"). Pruned
  combos simply have no Variant/Offer.
- **Lazy creation**: a `variant` row is created only for combinations the seller
  actually offers. A 5×6×4 grid = 120 possible; if the seller stocks 30, there
  are 30 variants. This keeps the combinatorial blow-up bounded.
- Per variant the seller sets: **SKU code, price (or "same as base" + optional
  delta), sale price + schedule, stock per warehouse, GTIN/barcode, weight/dims,
  variant‑specific media selection** (section 5), status.
- Bulk: CSV/grid editor for the variant matrix (like a spreadsheet), with
  row-level validation and an async import job (`05` section 3).

---

## 3. Data model (relational)

```
option_type            (id, code, name_i18n, data_type, has_swatch)
option_value           (id, option_type_id, code, label_i18n, swatch_hex, swatch_image_key,
                        position, status)                     -- status: active|deprecated
value_set              (id, option_type_id, name, deleted_at)  -- e.g. "Apparel sizes", scoped to an option_type
value_set_item         (value_set_id, option_value_id, position)

category_option        (category_id, option_type_id, applicability, is_variant_axis,
                        value_source, value_set_id, price_impact, position)
                        PK (category_id, option_type_id)

product                (id, category_id, brand_id NULL, title_i18n, description_i18n,
                        slug, status, base_price_minor NULL, currency, spec jsonb,
                        proposed_by_seller_id, deleted_at)
product_option         (product_id, option_type_id, position, required_value_id NULL)
                        PK (product_id, option_type_id)
                        -- required_value_id set when the product uses this axis but has
                        --   exactly one value (the "One Size" case), lets UI skip the picker
product_option_value   (product_id, option_type_id, option_value_id, position)
                        -- the subset of values THIS product offers on THIS axis

variant                (id, product_id, sku_code, gtin NULL, weight_g NULL, dims jsonb NULL,
                        status, position, deleted_at)
variant_option_value   (variant_id, option_type_id, option_value_id)
                        PK (variant_id, option_type_id)
                        UNIQUE (variant_id, option_type_id)   -- one value per axis per variant
                        -- the set of rows for a variant IS its combination
  -- integrity: a UNIQUE hash/signature column on `variant` = ordered concat of
  --   (option_type_id:option_value_id) prevents duplicate combinations per product

offer                  (id, seller_id, variant_id, price_minor, sale_price_minor NULL,
                        sale_starts, sale_ends, compare_at_minor NULL, condition,
                        handling_days, min_qty, max_qty, status, deleted_at)
                        UNIQUE (seller_id, variant_id) WHERE deleted_at IS NULL
warehouse              (id, seller_id, name, address jsonb)
stock                  (offer_id, warehouse_id, on_hand, reserved, safety_stock,
                        backorder bool, restock_eta)
                        PK (offer_id, warehouse_id)
stock_ledger           (id, offer_id, delta, reason, ref_type, ref_id, created_at)
buybox                 (variant_id, winning_offer_id, computed_at)
```

Price resolution for a (seller, variant):
`offer.sale_price ?? offer.price ?? (product.base_price + variant delta)`.
Store the resolved `price_minor` on the offer to keep reads simple; recompute on
change. Different RAM/ROM/Color prices ⇒ different variants ⇒ different offer
rows ⇒ naturally different prices. **Price is per variant, never per option
value** (a "Red +$5" rule is just seed data for the grid editor, not a runtime
model).

### Why relational is enough

- Options, values, and the product's chosen subset are plain M:N joins.
- A variant *is* its set of `variant_option_value` rows — arbitrary number of
  axes (0, 1, 2, 3, …) with no schema change.
- Stock and price are per `offer` rows — per seller, per variant.
- Availability of a specific combination = "does a non-deleted `offer` with
  `stock.on_hand - reserved > 0` exist for the `variant` whose
  `variant_option_value` set matches the picked values".
- JSONB appears only in `variant`/`product` denormalized copy pushed to the PDP
  read model and the search index (`11` section 3) for fast rendering — rebuildable.

---

## 4. Buyer-facing selection UX

Mirrors Amazon's "twister":

1. PDP loads with a **default variant** selected (buy-box winner, or the one in
   the URL: `/p/slug?v=<variantId>` for shareable/indexable deep links).
2. One picker per `product_option` in `position` order. Swatch options render a
   color chip or thumbnail (`option_value.swatch_*`); others render buttons
   (`Small … 3X-Large`) or a dropdown (storage).
3. As the buyer picks values, the UI resolves the matching `variant` and updates
   price, media (section 5), stock badge, delivery estimate, buy-box.
4. **Partial availability** (iphone screenshot): a value that has **no
   in-stock/serviceable offer** given the current other selections is shown
   disabled/greyed with a reason ("Unavailable", "Can't ship to your address",
   "See other sellers"). Selecting it either switches to the nearest available
   combination or shows the "other sellers / no featured offer" panel.
5. If the product has **one variant** (no options chosen by seller) → no picker,
   just price + add to cart.
6. Add to cart stores the concrete `offer_id` + `variant_id` (+ snapshot), never
   just "product + options as text".
   **Storefront (2026-11-17):** the API returns `options` (axes in `product_option.position`,
   values in `product_option_value.position`, only values some active variant uses) and
   `selectedVariantId` (first variant whose buy-box offer is in stock). The picker keeps the
   other current choices when that combination exists, otherwise jumps to the variant with
   the clicked value that keeps the most choices (in-stock first); values not offered with the
   current choices are dashed, out-of-stock combinations struck through
   (`apps/storefront/src/features/catalog/pdp/variant-model.ts`). Every value is a real
   `?v=` link, so the picker works without JS.
7. Deep link / SEO: canonical PDP is the product; each meaningful variant gets a
   `?v=` URL that sets the right selection server-side and emits variant-accurate
   `Offer` JSON-LD and metadata (`10` section 4). Not every variant is separately
   indexed — curated/representative ones only, rest `?v=` with canonical → base.

---

## 5. Media (photos + videos) — the critical part

Requirements: many images + videos per product; the *right* media shows for the
selected option value (pick White → see White photos); admin sets rules, seller
uploads, buyer sees/filters.

### Model

```
media_asset      (id, owner_type, owner_id, kind,           -- kind: image | video
                  file_key, poster_key NULL, poster_candidates [],
                  variants Json NULL,
                  width, height, duration_s NULL, blurhash NULL,
                  alt_i18n, position, status)
                  -- owner_type: product | offer
media_option_tag (media_asset_id, option_type_id, option_value_id)
                  -- 0..n tags. "this image is for Color=White (and Size=any)".
```

Rules:

- Media whose owner is **`product`** is shared catalog media (admin/first-seller
  curated, moderated). Media owned by **`offer`** is that seller's own shots for
  their listing (`offer_media` in `07`), lower trust, shown under "images from
  this seller".
- **Tagging**: a `media_asset` with **no** `media_option_tag` rows = default /
  applies to every variant. With tags on `Color=White` = shown when the selected
  variant's `Color` value is `White` (regardless of Size/other axes). Tags can be
  on more than one axis if needed (rare).
- **Resolution at render time** for a selected variant:
  1. media tagged to *all* of the variant's option values on tagged axes →
     "variant-specific gallery".
  2. fall back to media tagged to a subset (e.g. just `Color`) .
  3. fall back to untagged/default media.
  4. always include default media at the end so the gallery is never empty.
- **Videos** follow the exact same model (`kind = video`, `poster_key` for the
  thumbnail). "9 VIDEOS" in the headphone screenshot = 9 `media_asset` rows,
  `kind=video`, mostly untagged (brand/usage videos) — some can be color-tagged.
- The **swatch chip** itself is separate from the gallery: it comes from
  `option_value.swatch_hex` / `swatch_image_key` (a tiny representative image),
  set by admin for predefined values, by seller (pending normalization) for
  `open` values.
- **`file_key` & signed upload pipeline**: Implemented in Phase 1 (`POST /admin/v1/media/upload-url`,
  `StorageService` in `apps/api/src/storage/`). Supports both AWS S3 / MinIO (`STORAGE_PROVIDER=s3`)
  using `@aws-sdk/s3-request-presigner` (with pre-configured local MinIO service and auto-initialized
  `media` download bucket in `infra/docker/docker-compose.yml`) and local dev storage (`STORAGE_PROVIDER=local`,
  signed HMAC upload endpoint storing to `apps/api/public/uploads/` and served statically).
  Security & network resilience:
  - Dedicated `STORAGE_HMAC_SECRET` prevents predictable fallback attacks; dev environments generate
    ephemeral 32-byte hex secrets on boot if omitted, while production enforces a real secret.
  - Server-side destination path validation on `PUT /admin/v1/storage/upload` rejects path traversal (`..`,
    leading slashes, illegal chars, path escapes) independently of signature checks.
  - `STORAGE_UPLOAD_BASE_URL` env variable ensures presigned upload URLs work across remote/container review
    environments (not hardcoded to localhost).
  - Explicit CORS origin allowlist (`plan/16-security.md`) and preflight `OPTIONS` handling on `/admin/v1/storage/upload`
    with `crossOriginResourcePolicy: 'cross-origin'` enable secure direct browser binary PUT uploads across origins.
  `fileKey` in `media_asset` stores relative object-storage keys (e.g. `product/{id}/{timestamp}-{hash}-{filename}.jpg`).
  Dual-layer URL resolution:
  - `@shopnetic/contracts` exports `resolveMediaUrl(keyOrUrl, publicBaseUrl)` which leaves absolute URLs (`http://`, `https://`, `blob:`, `data:`) unchanged and joins relative object keys with `STORAGE_PUBLIC_BASE_URL`.
  - Backend `MediaService.toView()` computes and returns `url` and `posterUrl` using `STORAGE_PUBLIC_BASE_URL`.
  - Admin UI renders `asset.url || resolveMediaUrl(asset.fileKey, NEXT_PUBLIC_STORAGE_PUBLIC_BASE_URL)` to ensure thumbnails, video previews, and original asset links render correctly regardless of whether the asset has a full legacy URL or a relative object key.
  The admin UI `MediaFormModal` provides drag-and-drop file upload with live progress tracking,
  automatic media kind detection, and fallback manual key/URL input.
  - **Dropzone lock decision**: once a file is uploaded via the dropzone in a form session, the `fileKey` input is locked as read-only to prevent orphaning uploaded assets with hand-edited paths. Removing the file via the dropzone "x" button clears `fileKey` and unlocks manual typing.
  - **Amazon-style hover magnifier (`image-magnifier.tsx`) & Image Inspection Modal**:
    - High-resolution hover magnifier with cursor-following lens and flyout panel (or loupe).
    - Modal provides image gallery navigation (prev/next image), zoom controls (1.5x, 2.5x, 4x), keyboard panning (arrow keys), and fullscreen inspection.
    - Card thumbnail and overlay actions allow 1-click inspection of any image asset.
  Dev/CI seed data (`packages/db/prisma/seed/fixtures/seed-media.ts`) remains compatible.

### Who does what

| Actor | Media control |
|-------|---------------|
| **Admin** | Sets per-category media rules: min/max images, required angles, aspect ratio, max video length, whether video allowed, watermark/text policy. Curates/edits shared `product` media. Approves seller-proposed shared media. Moderation queue for all new media (auto image/text checks + human). Sets/edits swatch chips for predefined values. |
| **Seller** | Uploads `offer` media for their listing; may propose shared `product` media (→ moderation). Assigns `media_option_tag`s (marks which images are which color) via the variant/media manager. Reorders their gallery. Uploads a swatch image for a proposed `open` value. |
| **Buyer** | Sees the resolved gallery for the selected variant; can browse all media; thumbnails/`aria` from `alt_i18n`. Selecting a swatch swaps the gallery (no full reload — `28`). Filters "images from customers" vs "from seller" vs "from brand". |

### Corner cases

- Seller tags no images to a color that exists → that color falls back to default
  media (still valid, just not color-accurate). Warn the seller in the editor.
- Two sellers, same product, different `offer` media → PDP shows the buy-box
  seller's + shared media prominently; others under "from other sellers".
- Image fails moderation → stays `status = under_review`, not shown, seller
  notified; the offer can still be `under_review` overall (`05` section 3).
- Option value deprecated but old media tagged to it → media hidden with the
  value; not deleted.
- EXIF/GPS stripped, re-encoded, served from cookieless CDN domain (`16` section 4).

---

## 6. Brands

### Model

```
brand         (id, name, slug, display_name_i18n, logo_key NULL, status,
               merged_into_brand_id NULL, deleted_at)   -- status: pending|active|rejected
brand_alias   (id, brand_id, alias)                     -- "JBL", "jbl", "JBL Audio"
brand_request (id, seller_id, proposed_name, proposed_logo_key, evidence jsonb,
               status, reviewed_by, reject_reason, resulting_brand_id, created_at)
category      (... , brand_requirement)   -- required | optional | none
```

### Rules

- `product.brand_id` is **nullable**. Whether a brand is required depends on the
  category (`category.brand_requirement`): `Electronics` → required;
  `Handmade`/`Generic` → `none`; most → `optional`.
- Seller picks an existing `active` brand (typeahead over `brand` + `brand_alias`).
- **Seller wants an unlisted brand** → creates a `brand_request` (name, logo,
  proof: brand registry / authorization letter / website). The product can be
  submitted meanwhile:
  - product goes to catalog moderation with brand shown as "pending: {name}";
  - on **approve**: a `brand` row is created (`status=active`), the request's
    `resulting_brand_id` set, the product relinked, seller notified;
  - on **reject**: seller may pick a different/no brand or appeal; product stays
    in draft.
- **Deduplication**: on request and on admin review, fuzzy-match proposed name
  against `brand` + `brand_alias`; suggest the existing brand instead of creating
  a near-duplicate.
- **Merge tool** (admin): merge `brand B` into `brand A` → set
  `B.merged_into_brand_id = A`, add `B.name` as a `brand_alias` of A, synchronously
  relink all referencing products (`catalog.product.brand_id`) from B to A within the transaction,
  and emit `brand.merged` (search reindex, cache purge). `catalog.brand_merged` audit event
  records `productsRelinked`. `ProductService.brandNameOf()` follows `mergedInto` as a fallback.
  B is soft-deleted and kept for audit/redirects.
- **Remove a brand**: only via merge or, if truly unused, soft-delete with
  `product.brand_id → SET NULL` for any stragglers (`25` section 2.3). Brand storefront
  page then 410s/redirects.
- Restricted brands (counterfeit-prone) can be flagged so new listings under them
  need extra verification (`16` section 6). **Built today: only the flag itself**
  (`brand.is_restricted`, admin toggle) — no downstream moderation flow reads it
  yet, so flipping it currently has zero effect on products/listings under that
  brand (see `plan/CODING-RULES.md`, 2026-09-17 entry). What the "extra
  verification" should actually *do* once that flow exists — block new product
  add/edit under the brand until reviewed, allow submission but hold publish,
  or just flag existing listings for a queue — is undecided (Q31, `22`).
- Brand display name is a localized field; `name`/`slug` are canonical/latin for
  matching and URLs.

---

## 7. Admin vs Seller vs Buyer — capability matrix

Grid table (borders between every cell), matching `03-users-and-rbac.md`
section 4. `yes` = can do it; `—` = cannot / not applicable; a parenthetical
(e.g. `yes (own)`, `yes (→ moderate)`) narrows or qualifies it.

+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Capability                                                                               | Admin                 | Seller                     | Buyer                    |
+==========================================================================================+=======================+============================+==========================+
| Define Option Types & global value sets                                                  | yes                   | —                          | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Configure category options (required/optional, variant-axis, value source, price impact) | yes                   | —                          | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Add values to a `predefined` set                                                         | yes                   | —                          | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Propose a new value for an `open`/`hybrid` axis (e.g. a color)                           | yes                   | yes (→ normalize/moderate) | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Choose which options a product uses + their order                                        | yes (on base product) | yes (own products)         | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Choose which values a product offers per axis                                            | yes                   | yes                        | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Generate / prune variants                                                                | yes                   | yes (own)                  | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Set price / sale / stock per variant                                                     | —                     | yes (own offer)            | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Upload & tag media to option values                                                      | curate shared         | yes (own + propose shared) | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Set swatch chip for a value                                                              | yes (predefined)      | yes (proposed value)       | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Pick / propose brand                                                                     | yes                   | yes                        | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Approve brand requests, merge brands                                                     | yes                   | —                          | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Approve new base products / shared media / values                                        | yes                   | —                          | —                        |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Select options, see resolved variant/price/media/stock                                   | —                     | —                          | yes                      |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+
| Filter search by option facets (color, size, storage…)                                   | —                     | —                          | yes (see `11` section 5) |
+------------------------------------------------------------------------------------------+-----------------------+----------------------------+--------------------------+

Rows marked `yes (→ …)` for Seller on value/media proposals are **decided
design, not yet built** (section 1.1). There is no seller UI at all yet
(`apps/seller` is an empty scaffold), so nothing in this row is reachable in
practice today.

---

## 8. Corner cases checklist (design each before build)

- **Zero options**: product has no `product_option` rows → exactly one implicit
  variant; no picker; offer/stock/media all attach to that single variant.
- **Required category option, single real value**: use `required_value_id` on
  `product_option`; UI hides the picker but the variant still carries the value
  (keeps search facets + data consistent).
- **Combinatorial explosion**: lazy variant creation; grid editor caps
  (warn > N; hard limit configurable); search index is per-variant but
  deduplicates display (`11` section 3, section 10 open question).
- **Same product, different sellers, different option sets**: options live on the
  **product**, so all sellers share them. A seller who only stocks some
  combinations just creates fewer offers. A seller who needs a combination that
  has **no variant yet** → "request new variant" → moderation creates the
  `variant` (values already exist) → seller adds the offer. A seller cannot
  invent a *new option type* for a shared product directly — they **propose it,
  admin approves** (section 1.1), same shape as a new Brand or Product. Not
  built yet: no request table, no endpoint, no seller UI.
- **Two products that look similar but differ in options** (Shirt A with
  Color+Size, Shirt B with none): they are **different `product` rows** with
  different `product_option` config. They may share a category and brand. Do not
  try to force them onto one product.
- **Price varies by multiple axes** (RAM + ROM + Color): each combination is a
  variant with its own offer price. The grid editor lets the seller enter a base
  + per-axis deltas as a *convenience* that expands into per-variant prices.
- **Partial stock / partial serviceability** across combinations: per-variant
  `stock`; per-seller `serviceability` (`07` shipping) → UI disables unreachable
  combinations with a reason (iphone screenshot behavior).
- **Option value renamed / merged** (e.g. "Grey" → "Gray"): values are additive;
  rename via `label_i18n` edit (safe, it's display only) or merge two values with
  a job that repoints `variant_option_value` + `product_option_value` + media
  tags, then deprecate the loser.
- **Deprecating a value that variants use**: not allowed to hard-remove; set
  `status = deprecated` → hidden for new products, existing variants/orders
  unaffected, search stops faceting it once stock is 0.
- **Attribute vs option**: `Impedance: 32 ohm` (headphones) is
  `is_variant_axis = false` → an attribute row, shown in the spec table, filterable
  in search, not a buyable choice.
- **Pack quantity** ("Number of Items: 1 or 4" in the shirt screenshot): model as
  an Option Type `Pack Size` with `is_variant_axis = true` (distinct SKU, price,
  stock per pack size). Not a `quantity` hack.
- **Guest deep-links a variant that later goes away**: `?v=` resolves → if the
  variant is gone, fall back to the product's default variant + a notice.
- **Config change after products exist**: additive-only (`25`); adding an
  optional option type does not touch existing products; adding a value to an
  open set is safe; anything removing/narrowing is a deprecate + migrate job.

## 9. Open questions (→ `22`)

- Q6 (already listed): per-variant vs per-product search index granularity —
  this doc assumes **per-variant** with display dedupe.
- Grid-editor hard cap on variant count per product (proposed: warn 100, block
  500 — tune).
- **Decided** (section 1.1, 2026-09-25): sellers can propose new Option Values
  and new Option Types, gated by admin approval — same shape as Brand/Product.
  Still open, mechanism only: `open` color values as free text + normalization
  dictionary vs. a curated master palette sellers map onto (leaning: curated
  master palette + alias, so facets stay clean) (Q26); whether Option
  Value/Type proposals get their own typed request tables (mirroring
  `brand_request`) or one generalized `catalog_request` table (Q34) — a
  schema/implementation detail, not a product-policy question anymore.
- Whether sellers can ever create a brand directly once "trusted" (fast-track),
  or always via request (leaning: always request, faster SLA for trusted).
- **Product activation readiness gate** (Q36, flagged 2026-10-28; **decided 2026-12-29**: at least one
  photo and one seller offer with a price, stock may be 0; not built yet, see `22`): only
  category-required option axes are currently checked before a product can go
  `active` (`assertRequiredCategoryOptionsConfigured`); nothing checks for
  image/media presence, price presence, stock/offer presence, or that Variants
  were actually generated from the configured option values — a product can go
  fully Active today with zero photos, zero price, and zero stock. Real-world
  multi-vendor marketplaces (Amazon/Etsy/eBay) block publish until a baseline
  (photo + price + category-required attributes) is met; single-merchant
  platforms (Shopify/WooCommerce) don't. Deferred for decision after the
  current Products UI re-sweep and its fixes are complete — see `tmp/claude.txt`.

---

### 9.1 Master Architectural Blueprint (2026 Edition) Gap Analysis & Flagged Implementations

The following specifications from `plan/gemini/comprehensive_architectural_blueprint_2026_10_28.md` represent gaps in the current implementation of the Catalog, Stock, Pricing, and Media domains. These are formally flagged for subsequent implementation phases:

1. **[FLAGGED - Missing Implementation] Batch, Lot & Expiry Tracking (Blueprint Entity 7)**:
   - *Current State*: Stock is tracked only as a single aggregate quantity per warehouse (`WarehouseStock.onHand`, `allocated`, `reserved`).
   - *Blueprint Specification*: Physical tracking of distinct shipments with batch/lot numbers, manufacturing dates (`mfg_date`), and expiration dates (`expiry_date`) for perishable, pharmaceutical, and date-sensitive merchandise. Requires `catalog.stock_batch` table linked to `catalog.warehouse_stock`.

2. **[FLAGGED - Missing Implementation] Multi-Batch Price, Stock Prioritization & Cost Accounting (Blueprint Entity 7)**:
   - *Current State*: Single `basePriceMinor` on product and `priceMinor` on seller offer. Inventory depletion deducts from generic warehouse balances without cost accounting.
   - *Blueprint Specification*: Ability for merchants to manage multiple concurrent batches of the same SKU with distinct acquisition costs (COGS) and dynamic selling prices. Automated inventory depletion sequencing based on accounting policies: First-In-First-Out (**FIFO**), Last-In-First-Out (**LIFO**), or First-Expired-First-Out (**FEFO**).

3. **[FLAGGED - Missing Implementation] Standardized Measurement Units & Continuous Quantities (Blueprint Entity 1.7)**:
   - *Current State*: Discrete quantity integers only (e.g. 1 shirt, 2 laptops).
   - *Blueprint Specification*: Universal measurement unit framework supporting continuous physical quantities (weight: kg, g, lb, oz; volume: L, ml, fl oz; length: m, cm, in) and automated unit-price normalization (e.g. "$1.25 / 100g", "$0.18 / fl oz") displayed prominently on PDPs and search result cards for consumer transparency.

4. **[CORRECTED 2026-10-28 — largely already implemented, was mis-flagged] Backorders &
   Pre-Orders (Blueprint Entity 7)**:
   - *Current State*: Already built, not a gap. `Stock.backorder` (boolean) and
     `Stock.restockEta` (timestamp) exist (`packages/db/prisma/schema.prisma:976-977`),
     wired through `stock.service.ts` / `offer.service.ts`, directly drive Buy-Box
     eligibility (`buybox.service.ts`: `allowsBackorder = o.stocks.some((s) =>
     s.backorder)`), and have a working admin UI (Backorder toggle in
     `stock-adjust-modal.tsx`, "Backorder Available" badge in
     `product-offers-dialog.tsx`).
   - *Still genuinely open*: whether the **storefront** (buyer-facing PDP/cart)
     surfaces backorder status and the restock ETA to buyers and allows checkout on a
     backordered item — not verified either way; narrower in scope than the original
     flag implied.

5. **[UPDATED 2026-11-10 — Built] Shadow Versioning & Draft Copies for Live Product Updates (Blueprint Entity 8, plan/32 §6)**:
   - *Implemented State*: Fully built in Batch 2 via `catalog.product_shadow_draft`, `ShadowDraftService`, `ShadowDraftController`, and admin review queue + side-by-side diff modal (`ShadowDraftDiffModal`). Supports:
     - Polymorphic owner entities (`ownerType: 'product' | 'offer' | 'stock'`).
     - Atomic live-row updates with Buy-Box recalculation (`BuyboxService.recalculate`) on draft approval.
     - 3-state partial approval (`approve` | `undecided` / pending | `reject`) where unselected fields stay pending in the draft. Supports all-reject batches (removing rejected proposals while leaving remaining fields pending, or transitioning the draft to rejected if 100% of proposed fields are rejected).
     - Same-row reopened draft lifecycle (Decision 1) with snapshot isolation: when a previously-rejected draft is reopened by a new edit, the snapshot represents exclusively the newly submitted changes, pruning old rejected fields to prevent accidental resurrection.
     - Explicit foreign key constraint (`ON DELETE RESTRICT`) on `product_id`, paired with atomic application-level cancellation (`cancelPendingDraftsForProduct`) inside product archive/soft-delete transactions.
     - Synchronous transactional email notifications via `MailQueueService` delivering approval, rejection, and partial approval notices with feedback notes to draft proposers.
   - *Blueprint Specification*: When a merchant or staff member edits sensitive attributes of an active product or offer, an isolated **Shadow Draft Copy** (`catalog.product_shadow_draft`) is generated. The live entity remains publicly visible and buyable on storefronts without alteration while proposed edits undergo staff moderation review. Upon admin approval, the shadow draft merges atomically into the live entity record.

6. **[UPDATED 2026-11-10 — Built] Field-Level Sensitivity Classification for Product Updates (Blueprint Entity 8, plan/32 §6)**:
   - *Implemented State*: Fully built in Batch 2 via `SensitivityClassificationService` enforcing 3 tiers with price spike ($\ge 30\%$) calculation across Products, Offers, and Stock:
     - *Product table*: `categoryId`, `brandId`, `titleI18n`, `slug`, `currency`, `basePriceMinor` ($\ge 30\%$ spike) $\to$ Tier 3; `descriptionI18n`, `spec` $\to$ Tier 2; `basePriceMinor` ($< 30\%$) $\to$ Tier 1.
     - *Offer table*: `currency`, `condition`, `priceMinor` ($\ge 30\%$ spike) $\to$ Tier 3; `conditionNotes` $\to$ Tier 2; `salePriceMinor`, `saleStartsAt`, `saleEndsAt`, `handlingDays`, `minQty`, `maxQty`, `priceMinor` ($< 30\%$) $\to$ Tier 1.
     - *Stock table (Operational Invariant & Scaffolding Note)*: `stock.service.ts` is fully wired to `SensitivityClassificationService` and `ShadowDraftService` matching `offer.service.ts`. By explicit architectural design (matching plan/32 §6, Decision 13, and Amazon operational models), every stock field (`onHand`, `safetyStock`, `backorder`, `restockEta`) is classified as Tier 1 (auto-apply instantly with zero review friction). Consequently, Stock review queue diversion is currently inert / a no-op by design, serving as an architectural enforcement point ready if future Tier-2/3 stock attributes are introduced.
   - *Blueprint Specification*: Risk-tiering matrix for product attribute changes:
     - *Tier 1 (Auto-Approved / Low-Risk)*: Stock allocations, inventory updates, routine offer adjustments, search tags, price change < 30%.
     - *Tier 2 (Async Review / Low-Friction)*: Description updates, rich text specs, condition notes (auto-applies + audit logged).
     - *Tier 3 (Hard Block / Immediate Review)*: Title changes, category re-assignment, brand changes, slug, currency, condition, price spikes ($\ge 30\%$). Diverted to shadow draft for staff review.

7. **[UPDATED 2026-11-09 — largely built, pending brand watermarking] Automated Media Processing Pipelines & Transcoding (Blueprint Entity 12)**:
   - *Current State*: Automatic thumbnail generation, modern-format transcoding, and adaptive-bitrate video streaming are **built and verified**: 18 responsive variants per image (6 widths × AVIF/WebP/JPEG) plus the same treatment for video poster frames, async BullMQ worker, EXIF/GPS stripping with auto-orientation on upload (+ backfill script for pre-existing assets), AWS Rekognition image content moderation (sync, hard-block), video content moderation via Rekognition's async `StartContentModeration` with pending hold and delayed polling worker (Phase 5), blurhash placeholder generation with client-side canvas data-URL rendering and backfill script (images + video posters), and HLS + DASH adaptive-bitrate video transcoding (Phase 6, 4-rendition ladder: 240p/480p/720p/1080p capped at source resolution, native ffmpeg, master playlist + DASH manifest, admin preview player).
   - *Still genuinely open, never addressed*: automated brand watermarking — no decision round has touched this; still a real gap in this item's original scope.
   - *Blueprint Specification*: Asynchronous BullMQ worker pipeline performing automatic thumbnail generation, format transcoding to modern web formats (WebP, AVIF), automated brand watermarking, and HLS/DASH adaptive bitrate transcoding for smooth video playback under constrained mobile networks.

8. **[FLAGGED - Missing Implementation] 360-Degree Spins & Interactive 3D Model Assets (Blueprint Entity 1.4, 18)**:
   - *Current State*: Media asset types are limited to `photo` and `video`.
   - *Blueprint Specification*: Ingestion and presentation of orbital 360-degree spin image frame sets and standardized 3D models (`.glb` / `.usdz`) rendered via `<model-viewer>` with orbital rotation and AR room projection.

9. **[FLAGGED - Missing Implementation] Global Brand Registry & Manufacturer Identification (Blueprint Entity 1.2)**:
   - *Current State*: Brands are tracked with name, slug, website, and text aliases (`brand_alias`).
   - *Blueprint Specification*: Standardized mapping of brands to authoritative global manufacturer registries, Manufacturer Part Numbers (MPN), and GTIN / UPC / EAN prefix ranges to enforce catalog harmonization and eliminate duplicate brand listings across multi-vendor imports.

10. **[FLAGGED - Missing Implementation] Multi-Country Regional Pricing & Tiered B2B Volume Pricing (Blueprint Entity 9)**:
    - *Current State*: Single `basePriceMinor`/currency on `Product` (base/reference
      price) and single `priceMinor` per `Offer` (the actual sellable price) — `Variant`
      itself carries no price field. No region or quantity-tier overrides at any level.
    - *Blueprint Specification*: Region-specific price overrides (e.g. different baseline pricing for US, UK, and EU markets) and quantity-based volume discount tiers (e.g., 1–10 units = $15, 11–50 units = $12, 51+ units = $10) configured at the offer level.

11. **[FLAGGED - Missing Implementation] Factory-to-Doorline Provenance Badges & Supply Chain Journey (Blueprint Differentiator 7, Plan 38)**:
    - *Current State*: Products track category, brand, options, variants, offers, and media assets; no supply chain origin or certification milestones are tracked.
    - *Blueprint Specification*: Verified supply chain timeline attached to products (`catalog.supply_chain_node`) detailing raw materials source, manufacturing facility certifications (BSCI, SMETA, ISO 14001, OEKO-TEX), quality assurance inspection, and domestic logistics routing, complete with audit documents and verified ESG badges on PDP headers.

12. **[FLAGGED - Missing Implementation, 2026-10-30] Formal Product/Fulfillment Class Taxonomy
    (`plan/gemini/GEMINI_PRODUCT_IMPLEMENTATION_REQUIREMENTS_2026_10_28.md` section 4)**:
    - *Current State*: Every variant is modeled as the same kind of physical good — `length_mm`/
      `width_mm`/`height_mm`/`weight_g` are present on every `Variant` row, and (as of the 2026-10-29
      Group 3 fix round, item 20) are now **required to be positive integers whenever provided**. There
      is no `product_class`/`fulfillment_type` field anywhere, and no notion of a digital/virtual SKU
      (skips warehouse allocation, issues an instant key/entitlement), a service/warranty SKU (logically
      attached to a physical SKU, fulfilled via voucher), or a bundle/kit SKU (atomically decrements
      stock from multiple *component* SKUs rather than carrying its own stock). Freight/landed-cost
      language exists only at checkout/tax time (`12`, `33`, `38`), never as a catalog-level
      classification the product/variant itself carries.
    - *Blueprint Specification*: A `ProductClass` enum (Standard Physical / Bulky-Freight / Digital &
      Virtual / Service & Warranty / Bundles & Kits / Multi-Packs) driving whether dims/weight are
      required at all, whether the item occupies warehouse stock, and how fulfillment is routed.
    - *Why this matters now, not just later*: the dims-positive validation added this session
      (`variantDimsSchema`, `packages/contracts/src/catalog.ts`) implicitly assumes every variant is a
      measurable physical object. That's correct for 100% of today's catalog, but is the kind of
      assumption that becomes a real bug the day a digital/service SKU is introduced without a
      corresponding class field to exempt it. Worth keeping in mind as a forward-compatibility note on
      that validation, not just a someday-feature.
    - Note: the *readiness matrix* in the source document above claims this domain is "**Implemented**
      (Dims > 0 validated, classes mapped)" — the dims-positive half is now true, but "classes mapped" is
      not; no such taxonomy exists in `packages/db/prisma/schema.prisma`. Flagging the overstatement here
      rather than editing that document, which stays as a frozen historical reference.

13. **[FLAGGED - Missing Implementation, 2026-10-30] Pre-Cart Personalization Attributes
    (`plan/gemini/GEMINI_PRODUCT_IMPLEMENTATION_REQUIREMENTS_2026_10_28.md` section 2.3)**:
    - *Current State*: No mechanism anywhere in the catalog, cart, or order-line schema for a
      buyer-supplied customization that doesn't generate a distinct SKU/variant (e.g. a laser-engraved
      name on a watch back, custom text/upload for a printed canvas). Every current purchasable
      distinction is modeled as a `Variant` (a real, pre-existing SKU row) or an `Offer` attribute — there
      is no "free-text/asset the buyer supplies at add-to-cart time, validated and preserved on the order
      line" concept.
    - *Blueprint Specification*: A per-product (or per-category-option) flag marking certain attributes
      as personalization inputs rather than variant axes; validated at the Cart API boundary (length
      limits, profanity/content checks, file-type/size limits for uploads) and copied verbatim onto the
      order line item at checkout (never re-derived later, same immutability principle as `32`'s Order
      Invariant).
    - *Scope note*: genuinely new — not a restatement of anything already flagged in this file or in
      `12-cart-checkout-orders.md`.

14. **[PARTLY BUILT 2026-11-17 — was FLAGGED 2026-11-09] Storefront PDP Media Consumption & Display**:
    - *Built (storefront redesign phase 3)*: `apps/storefront/src/features/catalog/pdp/` — the
      gallery resolves media for the selected variant with the section 5 rules
      (`variant-model.ts` `resolveGallery`, unit-tested), swaps instantly on a picker change,
      shows thumbnails (hover-preview on mouse), a 2× hover magnifier, a full-size viewer with
      arrow keys, and plays `kind=video` assets with a native `<video controls>` + poster. The
      product endpoint now returns only `active` media with alt text, responsive `variants`
      (absolute URLs) and blurhash, and the selected variant's images go into `Product` JSON-LD.
    - *Deferred (blocked on transcoding pipeline output and seller offer-media upload pipeline)*:
      HLS/DASH adaptive playback and `offer`-owned seller media ("images from this seller") are
      deferred. There is currently no active data for either (0 media rows have `streamingManifests`
      and 0 have `owner_type = offer`, and no seller offer-media upload workflow exists yet). When
      built: `hls.js` will be dynamically imported only when an HLS manifest exists, Safari will use
      native HLS playback, with graceful fallback to source MP4.
    - *Current State*: `apps/storefront/src/components/product-media.tsx` is a 42-line single-image
      `ResponsiveImage` wrapper only — no multi-asset gallery/carousel, no video playback at all, no
      HLS/DASH player (so item 7's transcoding output, once built, has nothing to render it on
      storefront), no zoom/magnifier (admin has one via `ImageMagnifier`, storefront doesn't).
    - *Blueprint Specification*: full buyer-facing PDP media gallery — multi-image/video carousel that
      reacts to variant selection (swapping to the media tagged for a selected option value), video
      playback with adaptive HLS/DASH streaming, zoom/magnifier parity with the admin experience, and
      product image data included in the PDP's JSON-LD structured data (`10-seo-strategy.md` already
      specs `Product` JSON-LD for the PDP but doesn't detail the image-gallery UI itself).
    - *Scope note*: deliberately deferred, not yet scoped in detail — needs to be designed as part of
      the Storefront Browsing Experience / PDP build (`AGENTS.md` roadmap, Phase 1, "What Still Left"),
      not standalone, since it depends on variant-selection state and SSR/ISR data-fetching patterns
      that don't exist on the PDP yet either.

> **Readiness-matrix path corrections** (same source document as items 12–13, section 13 "Comprehensive
> Implementation & Readiness Matrix"): the matrix cites `plan/12-reviews-ratings.md` for Reviews &
> Q&A — that file is actually `12-cart-checkout-orders.md`; the real home is
> `35-reviews-ratings-and-disputes.md` (already a substantially fleshed-out spec, further along than
> "Planned" might suggest, though not yet implemented in code). It also cites
> `plan/28-search-recommendations.md` for Related Product Algorithms — `28` is actually
> `page-loading-and-rendering.md`; the real home is `27-merchandising-and-ranking.md` (collaborative-
> filtering co-purchase matrix already specced there), with the `pgvector`/semantic-embedding half of
> that domain covered separately in `37-artificial-intelligence-and-machine-learning.md`. Everything
> else in that document's 12 domains (structural hierarchy, option matrices, buy box, multi-warehouse,
> batch/lot, pricing, media, governance/shadow-drafts, search ranking/BM25) is already accurately
> reflected in this file, `32-catalog-lifecycle-and-product-guards.md` section 6, or
> `37-artificial-intelligence-and-machine-learning.md` — no further action needed there.

---

## 10. UI Tests Specification (Product & Sub-Features)

### Comprehensive Products UI Test Suite (Sorted & Grouped)

All Product UI tests are organized into functional feature groups in logical user-journey order. Error injection, artificial delay, and network resiliency tests are placed at the very end (Group 7).

```
Group 1: Base Product Management & Moderation Lifecycle
Group 2: Product Options Configuration & Governance
Group 3: Product Variants Matrix & Cartesian Generation
Group 4: Product Media Gallery & Variant Tagging
Group 5: Offers, Multi-Warehouse Stock & Buy-Box Management
Group 6: Catalog Review Queue, Shadow Versioning & Diff Governance
Group 7: Network, Loading & Resiliency Tests (CDP Interception & .env Latency)
```

---

#### Group 1: Base Product Management & Moderation Lifecycle

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Desktop Products List & Grouped Filters Popover | `ProductList` (`/catalog/products`) | Navigate to `/catalog/products` on desktop viewport (1440×900). | Displays header, search bar (`/` shortcut), grouped `Filters` popover button with active filter counter badge, and product table with Origin (1P/3P) and Status badges (defaulting to 'All' status filter on initial load). | `tmp/catalog/products/01-products-desktop-list.png` |
| **1.2** | Grouped Filter Popover & Clear Action | `ProductList` filters popover | Click "Filters" trigger button; adjust Status ("Draft"), Origin ("In-House (1P)"), Category, or Brand. | Popover mounts grouped controls; list updates smoothly; active filter badge increments; "Clear filters" button clears secondary filters and resets to Active view. | `tmp/catalog/products/12-products-filters-popover-open.png` |
| **1.3** | Debounced Search & Relevance Ranking | `ProductList` token search | Type query into search input (e.g. "Cotton"). | 250ms debounced token search fires once typing settles without UI stutter or duplicate requests; token search matches and scores across product Title and Slug fields (prioritizing exact phrase and all-token matches), deliberately isolating description AST JSON from text queries. | `tmp/catalog/products/04-products-filter-and-search.png` |
| **1.4** | Create 1P Product Modal | `ProductFormModal` | Click **"+ Add Product"** button. | Opens `ProductFormModal` with autofocus on Title input, auto-slug generator preview, Category select, Brand select, Base Price, Currency, and default Draft status badge with explanatory hint. | `tmp/catalog/products/02-products-create-modal.png` |
| **1.5** | Save 1P Product & Highlighting | `ProductFormModal` → `ProductList` | Fill required fields and submit. | Modal closes, success toast fires; Base Price trims leading zeros on blur (e.g. `0000000` -> `0`, `0019.99` -> `19.99`); new product appears pinned at top of list with amber highlight tint via `useHighlightTarget`. | `tmp/catalog/products/03-products-created-row.png` |
| **1.6** | Category Locked Invariant on Edit | `ProductFormModal` (Edit mode) | Click "Edit" on an existing product in row menu. | `ProductFormModal` opens in edit mode; Category field is rendered as an immutable read-only badge with explanatory hint; Title, Brand, and Description remain editable. | `tmp/catalog/products/05-products-edit-modal-locked-cat.png` |
| **1.7** | 3P Vendor Proposal Moderation & Review Read-Only Mode | Moderation banner & actions (`ProductFormModal`) | Click "Review" on a 3P `pending_review` product row. | Opens moderation modal with all product fields disabled in read-only state with enhanced contrast design-system wide (title, slug, brand, category, description without focus ring on click, price, currency, status); vendor proposal banner resolves seller name (`Proposed by vendor: {sellerName}`) via direct `getSeller` endpoint; backend rejects field edits on pending products (`PRODUCT_IN_REVIEW` 422); approve requires `Permission.PRODUCT_APPROVE` and logs `catalog.product_approved`; reject prompts feedback modal and writes `spec.rejectionNote` / `spec.rejectedAt` with `catalog.product_rejected` audit event; all 4 sub-dialogs (Options, Variants, Media, Offers) enforce read-only view mode with "Pending Review" warning badge and blocked mutations. | `tmp/catalog/products/06-products-review-modal-vendor-3p.png` |
| **1.8** | Approve & Publish Workflow & Reactive Removal | Moderation action | Click "Approve & Publish" in review modal on pending review list. | Submits minimal status-only payload (`{ status: 'active', expectedUpdatedAt }`), omitting base product fields to satisfy backend `PRODUCT_IN_REVIEW` (422) guard; product status transitions to `active`; modal closes; product is reactively removed from the pending list view without a full page reload if active filter is pending. | `tmp/catalog/products/07-products-approved-active.png` |
| **1.9** | Soft-Delete with Undo Toast | `useSoftDeleteWithUndo` | Click "Archive" from product row dropdown menu. | Product is optimistically removed from list; single toast notification appears with actionable **"Undo"** button and 5s `TimerBar` progress countdown. | `tmp/catalog/products/08-products-soft-delete-undo.png` |
| **1.10** | Archived Tab & Status-Preserving Restore | `ProductList` (Archived view) | Switch to "Archived" status; click "View details" or "Restore" on archived product row. | "View details" opens read-only inspection modal with disabled inputs and no save button; "Restore" opens confirmation prompt with title `'Restore product?'` and message `'\"{name}\" will be moved back to the live list.'`, then restores product to its exact pre-archive status (preserved in `spec._previousStatus`); success notification displayed. | `tmp/catalog/products/09-products-archived-tab.png` |
| **1.11** | Responsive Breakpoints (<1200px Card View) | `ProductList` & Modals | Emulate viewports between 390px and 1200px. | Desktop table switches to responsive card list below `xl` (1200px); desktop table wraps in horizontal scroll container (`min-w-[900px]`); modal headers use `pr-10/12` clearance so close button never overlaps titles or action buttons. | `tmp/catalog/products/10-products-mobile-cards.png` |
| **1.12** | Secondary Filter Reset on Status Change | Status dropdown (`ProductList`) | With secondary filters set (search query, origin, category, brand), switch status in popover. | Secondary filters and search query automatically reset to default empty state, preventing false 0-result empty states in destination status. | `tmp/catalog/products/13-products-status-filter-reset.png` |
| **1.13** | Two-Line Title Layout, Cell Truncation & Single-Line Price | `ProductList` table cells | Inspect long product titles, categories, and brands on narrow viewports. | Product title formats cleanly across up to two lines (`line-clamp-2 leading-snug break-words max-w-[280px]`) with origin badge (`1P`/`3P`) pinned to the top-right and optical baseline alignment (`shrink-0 mt-0.5`), clamping with ellipsis on line 2; full title accessible via `title=` hover tooltip; categories and brands truncate cleanly with tooltips; base price is single-line fixed-width `tabular-nums font-mono whitespace-nowrap`; unbranded items display `—`. | `tmp/catalog/products/14-products-cell-truncation-and-price.png` |
| **1.14** | Clean Edit No-Op Save Bypass | `ProductFormModal` (Edit mode) | Open edit modal on an existing product without making changes (`!isDirty`) and click save. | Clean modal skips the redundant backend PUT request and closes immediately; modified/dirty forms proceed with standard mutation and optimistic concurrency check. | `tmp/catalog/products/05-products-edit-modal-locked-cat.png` |
| **1.15** | Archived Reference Name Resolution | `ProductOptionsDialog` & `ProductList` | Open product options or product list referencing archived option types, categories, or brands. | Resolves human-readable names (`optionTypeName.en`, `category.name.en`, `brand.name`) instead of raw UUID strings; displays fallback localized badges when archived. | `tmp/catalog/products/15-products-archived-reference-names.png` |
| **1.16** | Mobile Card Labeled Layout & Inline 1P/3P Badge | `ProductList` (<1200px) | Inspect responsive card rendering on small viewports with missing brands or prices. | Renders structured labeled rows: title with adjacent inline origin badge (1P/3P), slug, category, Brand ("Brand: X" or "Brand: —"), Base Price ("Base Price: X" or "Base Price: —"), and Status; eliminates ambiguous bullet chains ("•—•—"). | `tmp/catalog/products/10-products-mobile-cards.png` |
| **1.17** | TipTap ProseMirror Rich Description Editor (B3) | `ProductFormModal` (`RichTextEditor`) | Open Create or Edit product modal. Click toolbar buttons (Bold, Italic, Strike, Superscript, Subscript, Align Left/Center/Right/Justify, H2, H3, BulletList, NumberedList, Blockquote, Divider, Link, Clear Formatting, Undo, Redo); insert and manipulate tables via Table popover (Insert 3×3, Add row before/after, Add column before/after, Delete row, Delete column, Delete table); insert curated e-commerce emojis via Emoji popover; enter link in popover with or without selected text; insert reusable structured content template (Features & Specifications, Care & Maintenance, Why You'll Love It); toggle full-screen distraction-free mode (or press Escape); inspect bounded scroll container, live word & character counts in footer bar, and size indicator near 50KB limit; inspect unsaved draft recovery banner on page reloads with Restore and Discard actions; test Escape key while inside fullscreen distraction-free mode within parent modal with and without open popovers; verify draft isolation across products, create-mode cancellation cleanup, and auto-clear on save. | ProseMirror AST schema validates strictly at contract boundary (50KB cap, node/mark allowlist including table with `align: 'left' | 'center' | 'right'` cell attribute and superscript/subscript, protocol validation rejecting `javascript:`/`data:`); `isDocEmpty` recursively traverses AST nodes to detect nested tables and content at any nesting depth; toolbar is memoized (`EditorToolbar`) with local TipTap event listeners (`selectionUpdate`/`transaction`), eliminating parent component re-render churn during cursor movement while instantly updating active button styling; Text alignment sets nullable attributes (`textAlign: 'left' | 'center' | 'right' | 'justify'`); Table controls insert resizable ProseMirror table structures formatted cleanly in `docToPlainText` with full before/after row & column symmetry without popover badge crowding; Emoji picker inserts curated symbols (`⭐`, `🔥`, `✨`, `📦`, `🏷️`, etc.); Link popover validates URLs (`http(s)://`, `mailto:`, `tel:`, `/` with WHATWG control-character and protocol-relative escape rejection) with distinct "Edit link" title and requires display text when selection is empty while skipping text input when editing highlighted text; pre-made category-neutral templates dropdown (Features & Specifications, Care & Maintenance, Why You'll Love It) inserts localized next-intl structured AST nodes conforming to schema; full-screen button expands editor to an immersive overlay with capture-phase Escape listener that closes open toolbar popovers first before exiting fullscreen, using `e.stopImmediatePropagation()` so the parent form modal is never dismissed; footer bar continuously computes and displays live word count, character count, and UTF-8 JSON byte length (`X words • Y characters | Z KB / 50 KB`); draft recovery isolates drafts using scoped keys (`shopnetic:draft:product-desc:${id}` for edit, `shopnetic:draft:product-desc:create` for create), re-validates drafts with `productDescriptionDocSchema.safeParse` before restoration (discarding corrupt entries), normalizes keys recursively for deterministic doc comparison across PostgreSQL JSONB key reordering, automatically clears drafts upon successful save and upon closing/canceling create mode or route unmount with React StrictMode-resilient delayed cleanup (preventing cross-product draft leakage while surviving dev mount-cleanup-remount), and fully suppresses drafts and recovery banners in read-only / review mode (`disabled=true`); container enforces bounded height (`min-h-[140px] max-h-[260px] overflow-y-auto`) with a pinned toolbar preventing modal blowout; contenteditable container implements native ARIA role='textbox' and aria-disabled with dedicated label[for] click-to-focus delegation without redundant hidden inputs or Chrome aria-hidden interventions; read-only review/view modes disable toolbar, template selection, and input; JSON AST saves seamlessly to `description_i18n` with backward-compatible string-to-doc conversion. | `tmp/catalog/products/16-products-rich-description-editor.png` |
| **1.18** | ProductFormModal Field Validation & Server Error Mapping | `ProductFormModal` | Attempt submission with empty title, invalid slug regex / reserved slug (`admin`), or invalid price decimals (`19.999` in USD). Trigger server errors (`PRODUCT_SLUG_TAKEN` 409, `PRODUCT_BRAND_REQUIRED` 422, `PRODUCT_BRAND_NOT_ALLOWED` 422, `VALIDATION_ERROR` 422). | Client-side Zod schema blocks submission and renders inline field errors: `"Please enter a product title."` for empty title, `"Lowercase letters, digits, and single hyphens only."` for invalid/reserved slug, and `"Enter a valid non-negative number."` for invalid price decimals; API rejects are caught and mapped cleanly via `FIELD_FOR_CODE` to inline field errors (`"That product slug is already in use."` for slug, `"This category requires a brand. Please select a brand."` or `"This category does not allow a brand. Please select None."` for brand), while unmapped/generic backend validation errors display the top banner alert `"Please check the highlighted fields."` without unhandled exceptions or blank screens. | `tmp/catalog/products/17-products-form-validation-errors.png` |
| **1.19** | Searchable Category & Brand Comboboxes | `CategoryCombobox` & `BrandCombobox` | Open Create Product modal; click Category or Brand picker; type search query into filter input. | Category combobox displays hierarchical ancestors / breadcrumb path (`c.path`) avoiding branch ambiguity (e.g. "Electronics > Audio > Headphones"); Brand combobox queries server dynamically via debounced `listBrandsPage({ q, limit: 30 })` eliminating the previous 100-item fixture truncation bug; both comboboxes support keyboard navigation and clear selection. | `tmp/catalog/products/18-products-category-brand-comboboxes.png` |
| **1.20** | Base Price Ceiling & Slug Auto-Regeneration on Edit | `ProductFormModal` | Enter base price exceeding $999,999.00; on existing product edit, clear the slug input and save. | Base price validates against ceiling (`PRODUCT_BASE_PRICE_MAX_MINOR = 99_999_900n` / $999,999.00) with localized error `"Base price cannot exceed $999,999.00."`; clearing the slug on edit automatically regenerates a valid slug from the English title (`slugify(titleEn)`), eliminating silent validation failures. | `tmp/catalog/products/19-products-price-ceiling-slug-fallback.png` |
| **1.21** | Rejection Feedback Length Bound & Character Counter | `ProductFormModal` (Reject proposal modal) | In review mode for vendor proposal, click "Reject to Draft"; type feedback into rejection note textarea. | Textarea enforces `PRODUCT_REJECTION_NOTE_MAX = 2_000` character limit with live `{note.length} / 2,000` counter; prevents unbounded JSON payload bloat on staff rejections. | `tmp/catalog/products/20-products-rejection-note-counter.png` |
| **1.22** | Brand Combobox Cursor-Based Infinite Scroll | `BrandCombobox` | In `ProductFormModal`, click the Brand combobox trigger; scroll down through the listbox; type search queries. | Replaces manual limit cap with `useScrollLoad` and `useDebouncedSearch`; automatically treats `max-h-56` listbox container as scroll root; fetches initial page with `limit=30` and appends subsequent pages via sentinel intersection observer without row duplication; merges known/selected brands for off-page label retention; clamps ArrowDown navigation at boundary of currently loaded items. | `tmp/catalog/products/21-brand-combobox-infinite-scroll.png` |
| **1.23** | Title, Slug & Description Live Validation, Length Bounds & Gauges | `ProductFormModal` | Type beyond bounds into Title (>200 chars), Slug (>200 chars), and Description (>10,000 chars / 50KB JSON); submit. | Title input removes restrictive `maxLength={200}` allowing natural typing with live `{count}/200` counter (amber at 90%, red at >200) and displays clear inline validation error `"Keep title to 200 characters or fewer."` on submit; Slug displays live `{count}/200` badge; Description enforces 10,000 character limit (`PRODUCT_DESCRIPTION_MAX_CHARS = 10_000`) with live counter badge (`{chars}/10,000`), turning amber at 9,000 and red at >10,000 with inline validation error and backend validation rejection; base price enforces min (0), max ($999,999.00), and currency minor unit constraints. | `tmp/catalog/products/22-product-form-live-counters-and-validation.png` |

---

#### Group 2: Product Options Configuration & Governance

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Missing Required Axes & Empty Axis Values Alert | `ProductOptionsDialog` | Open row menu on product and click "Configure Options". | `ProductOptionsDialog` opens; if mandatory category axes are unconfigured, renders top alert banner: *"This product is missing required category options: [AxisName]"*; if a required axis is configured but has 0 values selected, renders warning banner (`emptyRequiredSingle`/`emptyRequiredPlural`) and highlights table cell with *"No values selected (Required)"*; offered values table column displays localized labels with swatch hex circles for swatch option types; Single-value picker skip dropdown is localized. | `tmp/catalog/products/options-variants/01-product-options-dialog-missing-required.png` |
| **2.2** | Add Option Axis from Category | `ProductOptionsDialog` axis pool | Select required option (e.g. Size) from category pool dropdown; click "Add Option Axis". | Option added to table with "Variant Axis" and "Required by Category" badges; missing required banner dismisses. | `tmp/catalog/products/options-variants/02-option-size-added.png` |
| **2.3** | Select Offered Values Modal & Filter Search | `ValueSelectModal` | Click "Select Values" button on Size/Color row; type filter query into search box. | `ValueSelectModal` opens showing catalog values; search box filters values dynamically by code or localized label; clicking "Select all" / "Deselect all" updates filtered subset; empty search displays localized "No values match your search."; clicking "Save Values" persists configuration. | `tmp/catalog/products/options-variants/03-size-values-selection-modal.png` |
| **2.4** | Optional & Swatch Option Setup | `ValueSelectModal` (Color axis) | Add Color option axis; open `ValueSelectModal`. | Displays color chips, hex swatches, and labels; select subset (Black, White, Navy); save values. | `tmp/catalog/products/options-variants/04-color-values-selection-modal.png` |
| **2.5** | Fully Configured Options Display | `ProductOptionsDialog` table | Inspect options table with multiple axes. | Displays badges, offered values pill list with count, and Single Value Skip picker set to *"Normal variation (show picker)"*. | `tmp/catalog/products/options-variants/05-product-options-configured.png` |
| **2.6** | Single-Value Picker Skip Toggle | Single-value skip selector | On an option with one choice (e.g. One Size), select single value in skip picker. | Saves `requiredValueId`; shows hint that storefront will bypass the picker. | `tmp/catalog/products/options-variants/05-product-options-configured.png` |
| **2.7** | Destructive Option Delete Confirmation & In-Use Guard | `OptionDeleteConfirmModal` & in-use conflict guard | Click delete icon on an option axis. | Opens `OptionDeleteConfirmModal` with destructive confirm button; on confirmation, deletes option axis; if active (non-deleted) variants are using it, UI intercepts backend `409 CONFLICT`, auto-closes the confirm modal, and displays localized destructive banner: *"Cannot remove this option because existing variants are currently using it."*; if all variants are soft-deleted or none exist, the option is deleted cleanly and any orphaned soft-deleted variants for that option are purged. | `tmp/catalog/products/options-variants/resiliency/r02-option-in-use-by-variants-conflict.png` |
| **2.8** | Navigation Transition | Transition to variants | Click **"Manage Variants →"** button in dialog footer. | Options dialog gracefully closes and `ProductVariantsDialog` automatically opens. | `tmp/catalog/products/options-variants/06-variants-dialog-empty.png` |
| **2.9** | Archived & Pending Product View-Only Mode | `ProductOptionsDialog` (Archived / Pending product) | Open "Configure Options" on an archived or pending review product. | Dialog renders "Archived" or "Pending Review" badge and appropriate subtitle (`dialogSubtitleArchived`/`dialogSubtitlePending`); reachable from row menu for both archived and pending products; backend loads options cleanly (`allowArchived=true`); Add Option toolbar, Delete action buttons, and Actions column header are hidden; Single Value Skip selector is disabled; backend mutations blocked with 409 conflict (`PRODUCT_PARENT_ARCHIVED`/`PRODUCT_IN_REVIEW`). | `tmp/catalog/products/options-variants/05-product-options-configured.png` |
| **2.10** | Product Options Responsive Card View (<992px / `< lg`) | `ProductOptionsDialog` | Emulate viewports below 992px (`lg:hidden`). | Below 992px (`lg`), options table transforms into responsive card layout presenting option name, axis badge, applicability badge, offered value pills with swatches, and action buttons cleanly without horizontal table clipping or wrapping distortion. | `tmp/catalog/products/options-variants/15-product-options-responsive-cards.png` |
| **2.11** | Multi-Word Token Search & Scroll Pagination in Offered Values Picker | `ValueSelectModal` | Open "Select Values" modal on an option type; type multi-word query (e.g. "black red"); test scrolling with large value sets. | Uses tokenized search matching any word in code or label; ranks items by match score; progressive scroll-down pagination renders in batches of 25 items via `IntersectionObserver` sentinel; trailing clear button (`SearchInput`) clears query on click or `Esc`. | `tmp/catalog/products/options-variants/17-value-select-multi-word-search.png` |
| **2.12** | Cascade Variant Delete Confirmation on Option Value Removal | `ProductOptionsDialog` & `CascadeVariantDeleteConfirmModal` | In `ProductOptionsDialog`, deselect an offered value that active variants are currently using. | Intercepts save and displays `CascadeVariantDeleteConfirmModal`: "Removing {value} will delete {count} existing variants using it"; confirming triggers soft-delete with 5s countdown undo toast; backend defense-in-depth in `ProductOptionService.setValues` automatically marks referencing variants as soft-deleted and records `catalog.variant_deleted` outbox events, preventing ghost active variants and re-enabling "Generate Variants" and "+ Add Variant" buttons. | `tmp/catalog/products/options-variants/18-cascade-variant-delete-confirm.png` |

---

#### Group 3: Product Variants Matrix & Cartesian Generation

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Variants Empty State | `ProductVariantsDialog` | Open variants dialog before generation. | Displays clean empty state: *"No variants generated yet"* with action button **"Generate Variants"** and link **"← Configure Options"**. | `tmp/catalog/products/options-variants/06-variants-dialog-empty.png` |
| **3.2** | Cartesian Generator Modal & Combinations Guard | `GeneratorModal` | Click **"Generate Variants"** button; test high counts (>100 and >600); test search input and long SKU prefixes. | `GeneratorModal` computes Cartesian product; renders search input filtering combinations checklist by code, label, or suggested SKU; displays selection count label (`{selected} of {total} selected`); enforces hard cap of 600 combinations (`VARIANT_BULK_GENERATE_MAX = 600`) with localized error (`errMaxCombosExceeded`); executes pre-flight validation verifying SKU prefix + longest combination SKU does not exceed 64 characters (`VARIANT_SKU_MAX = 64`), blocking generation with `errPrefixTooLong` if exceeded; if any variant axis has 0 values selected, renders explanatory warning banner and disables generation. | `tmp/catalog/products/options-variants/07-cartesian-generator-modal-selected.png` |
| **3.3** | Bulk Variant Creation & Partial Recovery | Bulk generation mutation | Enter SKU prefix (e.g. `PROTEE-`), select all combinations, click "Generate". | Backend creates variants in bulk; table populates with variant rows displaying combination chips, SKU codes, active badges, and action buttons; on partial failure midway through creation, succeeded variants are persisted and automatically deselected from the checklist so the user can inspect errors and retry the remaining combinations without duplicate collisions. | `tmp/catalog/products/options-variants/08-variants-matrix-generated-table.png` |
| **3.4** | Edit Variant Metadata Modal & Hardened Bounds | `VariantFormModal` | Click "Edit" (`Edit2` icon) on a variant row; enter values exceeding limits into SKU (>64 chars), weight (>10,000,000g), or dimensions (>100,000mm). | `VariantFormModal` opens; combination badges are permanently locked; enforces `VARIANT_SKU_MAX = 64` (`err.skuLong`), `VARIANT_WEIGHT_MAX_G = 10_000_000` (`err.weightMax`), and `VARIANT_DIM_MAX_MM = 100_000` (`err.dimensionMax`); inputs use `type="text" inputMode="numeric"` with `integerKeyDownHandler`/`integerPasteHandler` and `noValidate` on form; handles 409 CONFLICT gracefully with localized error and background resync callback (`onConflict`). | `tmp/catalog/products/options-variants/09-variant-edit-modal-filled.png` |
| **3.5** | Real-Time Table Metadata Update | `VariantFormModal` save | Submit variant edit modal. | Variant row immediately updates showing new GTIN, formatted weight (e.g. `185g`), and formatted dimensions (`280 × 200 × 15 mm`). | `tmp/catalog/products/options-variants/10-variant-updated-in-table.png` |
| **3.6** | Variant Soft-Delete with Undo Toast & Optimistic Updates | `useSoftDeleteWithUndo` & variant row action | Click "Delete variant" icon button on a row; inspect modal header title and list behavior; click Undo. | Variant is optimistically removed from the list instantly without full list reload or skeleton flash; single toast notification appears with actionable **"Undo"** button and 5s `TimerBar` progress countdown; clicking Undo restores the variant immediately (optimistic restore + background verification) without closing the open Variants dialog (Radix dialog interaction with Sonner toast container guarded via `isToastInteraction`); modal header displays total variant count badge (`StatusBadge` tone neutral font-mono `{variants.length}`). | `tmp/catalog/products/options-variants/11-variant-deleted-row-removed.png` |
| **3.7** | Reciprocal Back-Transition | Back-navigation link | Click **"← Configure Options"** in footer. | Variants dialog closes and Product Options dialog seamlessly reopens with preserved options configuration. | `tmp/catalog/products/options-variants/12-navigated-back-to-options-dialog.png` |
| **3.8** | Duplicate Combination Collision Guard | Cartesian generator / variant creation | Attempt to generate combinations when some already exist, or submit a variant matching an existing combination signature. | Generator filters out existing signatures using pipe delimiter (`'|'`); backend rejects collisions with `VARIANT_COMBO_EXISTS` (409) based on deterministic sorted option-value tuple signature (`${optionTypeId}:${optionValueId}`). | `tmp/catalog/products/options-variants/resiliency/r02-option-in-use-by-variants-conflict.png` |
| **3.9** | Denormalized Combination Name Resolution & Mobile Row-Wise Footer | `ProductVariantsDialog` & `VariantFormModal` | Open variant edit modal or view variants list with archived option types or on mobile viewport (<768px). | Variant selections resolve option type names and value codes directly from backend-denormalized fields and fallback maps (never displaying raw UUID strings); dialog footer buttons arrange row-wise with wrap support rather than stacking into full-width vertical blocks. | `tmp/catalog/products/options-variants/10-variant-updated-in-table.png` |
| **3.10** | Inline Validation & Keystroke Hardening on Variant Form | `VariantFormModal` | Submit variant with malformed GTIN (<8 or >14 digits) or attempt typing/pasting letters/negative signs into weight or dimension inputs. | `react-hook-form` + Zod schema enforces 8-14 numeric digit barcode with localized inline error; `integerKeyDownHandler` and `integerPasteHandler` block non-digits; dimension inputs require positive whole numbers (>0) when provided (0 rejected with localized error); server contract `variantDimsSchema` enforces positive integers at boundary; form displays inline `Field error` and blocks API submission. | `tmp/catalog/products/options-variants/09-variant-edit-modal-filled.png` |
| **3.11** | Archived & Pending Product View-Only Mode | `ProductVariantsDialog` (Archived / Pending product) | Open "Manage Variants" on an archived or pending review product. | Dialog renders "Archived" or "Pending Review" badge and appropriate subtitle (`dialogSubtitleArchived`/`dialogSubtitlePending`); reachable from row menu for both archived and pending products; backend loads variants cleanly (`allowArchived=true`); "+ Add Variant" and "Generate Variants" buttons in header and empty state are hidden; variant row Edit and Delete action buttons are hidden; backend mutations blocked with 409 conflict (`PRODUCT_PARENT_ARCHIVED`/`PRODUCT_IN_REVIEW`). | `tmp/catalog/products/options-variants/10-variant-updated-in-table.png` |
| **3.12** | Server-Side Variant Pagination & Debounced Search Focus Retention | `ProductVariantsDialog` / `VariantService` | Type multi-word token query into variant search bar; inspect "Showing X of Y variants" counter; click "Load more variants". | Search input triggers 250ms debounced queries to `GET /admin/v1/products/:id/variants?q=...&limit=30`; backend executes multi-token search across SKU, GTIN, and option value codes / labels; dialog retains search input focus and cursor position throughout the fetch cycle without unmounting or re-opening the modal; dialog displays `"Showing {count} of {total} variants"`; "Load more variants" button appends the next page via offset cursor (`rankedNextCursor`), preventing unbounded DOM and payload size. | `tmp/catalog/products/options-variants/13-variants-pagination-search.png` |
| **3.13** | Responsive Table/Card Breakpoint & Right-Aligned Metrics Layout | `ProductVariantsDialog` (<1024px viewport) | Emulate viewport below 1024px (`lg:hidden`). | Below 1024px, table transforms into a responsive Card View displaying combination badges, status badge, SKU, GTIN, weight, dimensions, and action buttons; card content lays out with SKU on the left and GTIN, weight, and dimensions shifted to the full right (`text-right`) directly underneath the active status badge, eliminating whitespace gaps; card footer provides icon-only action buttons (Offers, Edit, Delete) with touch targets and descriptive aria-labels. | `tmp/catalog/products/options-variants/14-variants-mobile-card-view.png` |
| **3.14** | Variant Combination Re-Creation & Dynamic Button Re-Enabling | `ProductVariantsDialog` & `GeneratorModal` | In a product where all possible combinations have been generated (`allCombosGenerated` = true), click delete on a variant; observe dialog header buttons, combination banner, and generator modal. | Deleting a variant decrements `totalVariants`, immediately clearing the "All possible variant combinations have already been generated." banner and re-enabling the "Generate Variants" and "+ Add Variant" buttons; opening `GeneratorModal` displays the deleted combination in the Cartesian checklist ready to be re-generated; opening `VariantFormModal` populates option selects for the deleted combination; resiliently handles categories without explicit `categoryOption` mappings by falling back to assigned product options as axes. | `tmp/catalog/products/options-variants/11-variant-deleted-row-removed.png` |
| **3.15** | Mobile Full-Width Configure Options Button & Actions Footer | `ProductVariantsDialog` (<640px / `< sm`) | Emulate small viewports below 640px (`sm:w-auto`). | In `ProductVariantsDialog` footer, the "← Configure Options" navigation button expands to full width (`w-full sm:w-auto`), ensuring comfortable touch targets on mobile viewports while sibling action buttons wrap cleanly without horizontal overflow. | `tmp/catalog/products/options-variants/16-variants-mobile-footer.png` |
| **3.16** | Continuous Infinite Scroll Pagination for Product Variants | `ProductVariantsDialog` | Open "Manage Variants" dialog on product with >30 variants; scroll to bottom of modal. | Replaced button-based "Load more" with automatic scroll-triggered sentinel (`IntersectionObserver` with rootMargin and spinner); appends next page of variants seamlessly via cursor offset without page reload or manual click. | `tmp/catalog/products/options-variants/19-variants-infinite-scroll.png` |
| **3.17** | Multi-Word Token Search with Relevance Scoring for Variants | `ProductVariantsDialog` search | Enter multi-word query into variants search input (e.g. "white and red"). | Tokenizes query into words, filtering across SKU code, barcode, and combination name; candidate retrieval bounded at `take: 1000` with deterministic `orderBy: [{ position: 'asc' }, { id: 'asc' }]` significantly reduces truncation risk for products with up to 1,000 variants without dropping early-ordered variants (does not eliminate risk for products exceeding 1,000 variants); ranked in-memory by match score so variants matching multiple tokens float to top; trailing clear button (`SearchInput`) clears query on click or `Esc`. | `tmp/catalog/products/options-variants/20-variants-multi-word-search.png` |
| **3.18** | SKU Prefix Inline Error Positioning & Multi-Word Combination Search | `GeneratorModal` | Click "Generate Variants"; enter SKU prefix >64 characters; type multi-word query into combo search. | SKU prefix validation error renders directly beneath the SKU prefix input field inside a proper `Field` wrapper; combo search input tokenizes query and matches combinations containing any of the searched terms with trailing clear button. | `tmp/catalog/products/options-variants/21-generator-modal-inline-error.png` |
| **3.19** | Searchable Combobox for Variant Axis Selection | `VariantFormModal` | Click "+ Add Variant" or Edit on a variant row; inspect axis selection inputs. | Plain `<select>` dropdowns are upgraded to searchable `OptionValueCombobox` components featuring live search, keyboard navigation (`useComboboxKeyboardNav`), hex swatch indicator dots, and trailing clear button. | `tmp/catalog/products/options-variants/22-variant-axis-combobox.png` |
| **3.20** | Cascade Warning on Variant Delete with Attached Seller Offers (plan/32 Invariant #4) | `ProductVariantsDialog` & `CascadeVariantOfferDeleteConfirmModal` | In `ProductVariantsDialog`, click delete on a variant that has active seller offers attached. | Intercepts deletion and renders `CascadeVariantOfferDeleteConfirmModal` warning: *"{count} seller offer(s) are currently attached to \"{name}\". Deleting this variant will automatically soft-delete and disable all attached seller offers."*; confirming proceeds with soft-delete and shows 5s countdown undo toast; backend `VariantService.remove` soft-deletes attached offers in `inventory.offer` and writes `inventoryOutbox` records. | `tmp/catalog/products/options-variants/23-cascade-variant-offers-delete-confirm.png` |
| **3.21** | Readable Variant Toast Labels & 1-Character Size Search Filtering | `labelOfVariant` & `OptionValueCombobox` | Delete variant lacking custom SKU code; open axis combobox or value select modal and type 1-character queries ("s", "m", "l"). | Toast builds human-readable option name and label pairs from `v.selections` (e.g. *"Variant “Color: Navy” deleted."* or *"Single / Base Variant"*) instead of displaying raw internal UUID comboSignatures; search tokenizer supports `{ minLength: 1 }` with exact/prefix code bonuses (+100 for exact code match), allowing single-letter apparel size searches to immediately isolate options. | `tmp/catalog/products/options-variants/11-variant-deleted-row-removed.png` |
| **3.22** | Stacked Combination Layout with Full-Width SKU Preview & Truncation Fallback | `GeneratorModal` combination checklist | Open Cartesian Generator modal; inspect combination row layout on wide vs narrow screens. | Checkbox is top-aligned (`mt-0.5 shrink-0`) alongside a full-width flex content column (`min-w-0 flex-1 space-y-1`); combination badges render on the top line, with the suggested SKU preview placed on its own dedicated line below the badges, giving SKU text the full row width and preventing premature truncation while maintaining `min-w-0 block truncate` and full `title` tooltip fallback. | `tmp/catalog/products/options-variants/07-cartesian-generator-modal-selected.png` |
| **3.23** | Dynamic SKU Prefix Limit, Live Counter & Reactive Combination Re-Validation | `GeneratorModal` SKU prefix input | Type prefix in Generator modal; inspect live `{length}/{maxAllowedPrefixLength}` counter; check/uncheck combinations with varying suffix lengths. | Dynamic limit calculates as `VARIANT_SKU_MAX (64) - longest suggestedSku suffix among checked combinations`; input enforces dynamic `maxLength` and keystroke clamping; `useEffect` dynamically re-validates the already-typed prefix whenever checked combinations change, proactively flagging `errPrefixTooLong` if a newly checked combination causes combined SKU to exceed 64 chars, and clearing the error when unchecked; Generate button is disabled while prefix exceeds dynamic limit. | `tmp/catalog/products/options-variants/21-generator-modal-inline-error.png` |
| **3.24** | Stale Undo Toast Scoped Dismissal & Calm NOT_FOUND Fallback | `useSoftDeleteWithUndo`, `ProductVariantsDialog`, `ProductOptionsDialog` | Delete a variant; re-generate or create the same combination or an unrelated combination, or delete an option type; observe undo toast and click Undo. | Scoped dismissal via `dismissUndoIf`: creating a new variant or generating variants only dismisses a pending undo toast if the newly created combination matches `comboSignature` or `skuCode` (case-insensitive) of the soft-deleted variant (the exact collision conditions where backend hard-purges the soft-deleted tombstone). Unrelated variant creations or bulk generations preserve active undo toasts. In `ProductOptionsDialog`, removing an option type only dismisses a pending cascade-undo toast if the removed option type matches the one that was cascaded. Clicking Undo on an already-purged variant catches `NOT_FOUND` gracefully and displays a calm informational notification (*"This combination now has a new variant — nothing to undo."*) without generic red error alerts. | `tmp/catalog/products/options-variants/11-variant-deleted-row-removed.png` |
| **3.25** | Search Filter Preservation of All Combinations Generated State | `ProductVariantsDialog` search & completion gating | On a product where all combinations have been generated (e.g. 20/20), type a query into the variant search input. | `allCombosGenerated` evaluates against `unfilteredTotalVariants >= maxCombos`; active search filters reduce the displayed rows and update `showingCount` (e.g. *"Showing 6 of 6"*), but never falsely re-enable "+ Add Variant" or "Generate Variants" and preserve the *"All possible variant combinations have already been generated."* completion banner. | `tmp/catalog/products/options-variants/20-variants-multi-word-search.png` |
| **3.26** | Manual Variant Form Live Suggested SKU & User Override Preservation | `VariantFormModal` | Click "+ Add Variant"; select axis values in comboboxes; observe SKU Code input, type custom SKU, clear field, change values. | Dynamically generates a live suggested SKU code (e.g. `BLK-M`) by concatenating uppercase option value codes in axis order; automatically pre-fills the SKU field when pristine; if the user manually edits or clears the field, their input is strictly preserved across subsequent axis changes and accompanied by a *"Suggested: {sku}"* hint (suppressed when typed SKU matches the suggestion), ensuring SKU remains optional while eliminating blank SKU oversights. | `tmp/catalog/products/options-variants/22-variant-axis-combobox.png` |

---

#### Group 4: Product Media Gallery & Variant Tagging

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | Media Gallery Initial Open | `ProductMediaDialog` | Open row menu on product; click "Manage Media". | `ProductMediaDialog` opens displaying empty state: *"No media uploaded yet"*, upload action, and filter tabs (All, General, Variant-Specific). | `tmp/catalog/products/media/01-media-gallery-initial-empty.png` |
| **4.2** | Add Image Asset Modal & Clean Save Bypass | `MediaFormModal` | Click **"Add Media"** button; test opening existing asset and saving without edits. | Modal opens with Kind selector ("Image" vs "Video"), file key input, and alt text input; submitting without changes (`!isDirty`) skips redundant API call and closes immediately. | `tmp/catalog/products/media/02-add-media-modal-open.png` |
| **4.3** | Submit Image, Cover Badge & Untagged Invariant | Media position 0 resolution & Set as Main | Fill file key (`tee-white-front.jpg`), alt text, and save. | Image card appears at position 0; automatically designated as primary with amber **"Product Cover"** badge; "Set as Main" action is strictly restricted to untagged image assets (`asset.tags.length === 0`), updating `imageType: 'main'` with atomic sibling clearing; hidden for variant-tagged or already-cover media. | `tmp/catalog/products/media/03-media-image-added.png` |
| **4.4** | Add Video Asset with Poster | Video card & player overlay | Click "Add Media", select "Video" kind, fill video file key, mandatory `posterKey`, duration (24s). | Video card renders with center play button overlay and duration indicator pill (`24s`). | `tmp/catalog/products/media/04-media-video-added.png` |
| **4.5** | Option Axis Tagging | Media variant option selector | On image card, select option value tag (e.g. `Color: Navy`). | Card dynamically receives sky-blue **"Variant Lead"** badge, designating it as the leading photo when that variant is selected on the PDP. | `tmp/catalog/products/media/05-media-tagged-to-option.png` |
| **4.6** | Filter Tabs (General vs Variant) | Gallery filter tabs | Click "General (1)" tab; click "Variant-Specific (1)" tab. | "General" shows only untagged video; "Variant-Specific" shows only color-tagged image; count pills reflect accurate tallies. | `tmp/catalog/products/media/06-filter-tab-general.png` & `07-filter-tab-variant.png` |
| **4.7** | Transactional Reorder | Asset reorder buttons | Reorder assets using move forward/backward buttons. | Asset positions swap atomically; "Product Cover" badge re-evaluates to the new position 0 untagged asset. | `tmp/catalog/products/media/08-reordered-cover-changed.png` |
| **4.8** | Permanent Hard Delete Confirmation | Deletion confirm modal | Click delete button on media card. | Destructive confirmation modal opens displaying permanent deletion warning and storage key; confirming permanently removes asset. | `tmp/catalog/products/media/11-delete-confirm-dialog.png` & `12-media-deleted-success.png` |
| **4.9** | Cross-Dialog Navigation | Multi-modal transitions | Click footer buttons **"← Manage Variants"** and **"← Configure Options"**. | Seamlessly transitions back and forth between Options, Variants, and Media dialogs. | `tmp/catalog/products/media/09-transition-to-variants.png` & `10-transition-back-to-media.png` |
| **4.10** | Inline Validation & URL / Alt Formatting on Media Form Modal | `MediaFormModal` | Submit without file key or select Video kind without poster thumbnail; enter invalid file key with spaces or malformed URL; type text into alt field; attempt typing letters into duration input. | Enforces required and valid URL / storage key format on `fileKey` and `posterKey` (rejecting whitespace and invalid protocols), required `posterKey` for video assets, 200-character cap on alt text with live character counter (`{count}/200`), and 1–120s duration bounds via `mediaFormSchema` with localized inline field errors; blocks invalid keystrokes and paste. | `tmp/catalog/products/media/02-add-media-modal-open.png` |
| **4.11** | Archived & Pending Product View-Only Mode | `ProductMediaDialog` (Archived / Pending product) | Open "Manage Media" on an archived or pending review product. | Dialog renders "Archived" or "Pending Review" status badge and appropriate subtitle (`dialogSubtitleArchived`/`dialogSubtitlePending`); Add Media action button is hidden; media card delete and variant tag controls are disabled or hidden; backend mutations blocked with 409 conflict (`PRODUCT_PARENT_ARCHIVED`/`PRODUCT_IN_REVIEW`). | `tmp/catalog/products/media/01-media-gallery-initial-empty.png` |
| **4.12** | Option Tag Searchable Combobox & Boundary Containment (B11) | Media card option-tag combobox | Inspect option tagging combobox on media cards in right-most columns and on compact screens; type to search values; navigate with arrow keys. | Replaces plain Select with searchable `OptionValueCombobox` featuring live search input, ranked score matching, color swatch indicators, keyboard navigation, and clear/untagged option; trigger shrinks with `min-w-0 flex-1` inside media card cell; open popover panel aligns to end (`align="end"`) and stays within modal bounds preventing overflow. | `tmp/catalog/products/media/05-media-tagged-to-option.png` |
| **4.13** | Video Preview Playback Modal & Mobile Close Stacking (B10) | Video media card play trigger | Click play button or thumbnail on a video media asset card; test on mobile viewport (<640px). | Opens centered `VideoPreviewModal` mounting native HTML5 `<video src={asset.fileKey} poster={asset.posterKey} controls autoPlay muted />` (muted attribute prevents browser autoplay blocking); displays asset title / fileKey; provides Fullscreen toggle; 'Edit details' transitions to `MediaFormModal`; playback speed buttons (`0.5x`, `1x`, `1.25x`, `1.5x`, `2x`) synchronize bi-directionally via `onRateChange` and reset to 1x on reopen; previous/next controls and keyboard shortcuts (`ArrowLeft`/`ArrowRight`); on mobile/SP view, Close button is positioned **below** speed selector buttons; closing cleanly unmounts `<video>` terminating audio. | `tmp/catalog/products/media/14-video-preview-modal.png` |
| **4.14** | Media Form Modal Discard Changes Confirmation | `MediaFormModal` dirty exit guard | Modify any media field (e.g. alt text or variant tag) and attempt to close modal via X or Cancel. | `ConfirmDialog` (`tone="danger"`) opens warning that changes will be lost; confirming discards edits and closes; cancelling keeps modal open with state preserved. | `tmp/catalog/products/media/15-media-discard-dialog.png` |
| **4.15** | Two-Tab Stale Media Conflict Resync | `ProductMediaDialog` OCC resync | Edit same media asset in two browser tabs; save in tab 1, then attempt save in tab 2. | Tab 2 catches 409 conflict, marks `hadConflictRef`; upon dismiss, `onConflict` callback triggers silent background resync without full dialog reload or losing active filter tab. | `tmp/catalog/products/media/16-media-conflict-resync.png` |
| **4.16** | 1-Based Position Badges on Variant-Tagged Assets | Media card variant indicators | Inspect media cards with variant tags assigned. | Position badges format as 1-based indices (Pos 1, Pos 2…) matching human-readable editorial numbering across list and preview views. | `tmp/catalog/products/media/05-media-tagged-to-option.png` |
| **4.17** | Direct File Upload via Presigned URL | `MediaFormModal` dropzone / picker | Drop or browse an image/video file (<50MB). | Triggers `requestUploadUrl` to obtain presigned PUT URL and storage key; streams binary file with progress indicator; auto-populates `fileKey` input upon 100% completion; saves asset to catalog. | `tmp/catalog/products/media/17-direct-file-upload.png` |
| **4.18** | File Size Validation Cap (50MB) | `MediaFormModal` dropzone | Select a file exceeding 50MB. | Immediate client-side validation blocks upload displaying `"File exceeds maximum size (50MB)."`; skips network requests. | `tmp/catalog/products/media/18-upload-file-too-large.png` |
| **4.19** | Dropzone FileKey Read-Only Lock & Unlock on Removal | `MediaFormModal` fileKey locking | Drop or browse a file to complete upload; inspect File Key input; click the remove ("X" / "Change file") button in dropzone preview. | Upon upload completion, `fileKey` input locks to `readOnly` with confirmation hint (`fileKeyLockedHint`) and visual styling (`cursor-not-allowed select-all`), preventing manual hand-edits that orphan uploaded assets; clicking remove clears the uploaded file and unlocks `fileKey` for manual typing. | `tmp/catalog/products/media/19-filekey-locked-after-upload.png` |
| **4.20** | Amazon-Style Hover Magnifier & Image Inspection Modal | `ImageInspectionModal` & `ImageMagnifier` | Click image card or 'Inspect image' button; move cursor over image; toggle zoom levels (1.5x, 2.5x, 4x); toggle modes (Side preview vs Loupe); use arrow keys. | Opens `ImageInspectionModal` with wide responsive layout (`max-w-5xl xl:max-w-6xl`) and `overflow-y-auto overflow-x-hidden` preventing horizontal scrollbars while preserving vertical scrolling on constrained viewports; dedicated inspection guide placeholder reserves desktop space for seamless side flyout alignment without modal border clipping; forwards `publicBaseUrl` to internal `<ResponsiveImage>` resolving responsive picture source sets and zoom backgrounds against the active host environment (overriding stale/worker-baked URLs); smart auto-placement flips to left or insets to Picture-in-Picture opposite the cursor on constrained viewports; mode switcher toggles between Side preview and cursor-following Loupe; zoom controls update magnification scale; keyboard arrow keys pan lens; Escape dismisses lens without closing modal. | `tmp/catalog/products/media/20-image-magnifier-inspection.png` |
| **4.21** | Magic-Byte File-Type Rejection | `MediaFormModal` dropzone / API upload | Upload a file with a mismatched or invalid signature (e.g. renamed text file, HTML, or executable disguised as `.jpg` or `.mp4`). | Client-side slice reads magic bytes pre-upload and rejects with `"Invalid or unsupported media file format."`; if client check is bypassed, backend local-dev upload and worker reject with 415 `MEDIA_TYPE_INVALID`. | `tmp/catalog/products/media/21-magic-byte-rejection.png` |
| **4.22** | Video Duration Cap Enforcement (ffprobe 120s) | Video upload duration verification | Upload a video exceeding 120 seconds, including fractional boundary cases (e.g. 120.4s). | Client rejects pre-upload if duration metadata is readable; server-side/worker `ffprobe` preserves float precision, strictly rejecting any file > 120.0s with 422 `MEDIA_VIDEO_DURATION_EXCEEDED` and purging the uploaded file. | `tmp/catalog/products/media/22-video-duration-exceeded.png` |
| **4.23** | Video Structural Validation (ffprobe Streams & Integrity) | Corrupt video validation | Upload a corrupt video (valid container header but no decodable stream) or an audio-only file with a video extension (`.mp4`). | Worker `ffprobe` probes stream metadata; fails with 415 `MEDIA_TYPE_INVALID` (*"no decodable video stream"*), marks `MediaAsset.status = 'rejected'`, and purges the file from storage. | `tmp/catalog/products/media/23-video-structural-validation.png` |
| **4.24** | Kind-Switcher Lock & Extension Guard | `MediaFormModal` kind switcher | Stage an image or video in dropzone; observe Image/Video toggle buttons; switch kind manually when typing external URLs. | Kind switcher is locked and disabled (`disabled cursor-not-allowed`) while a staged upload exists; for manual URL entry, toggling kind automatically clears incompatible file extensions. | `tmp/catalog/products/media/24-kind-switcher-lock.png` |
| **4.25** | 3-Candidate Poster Auto-Generation & Selector UI (D6) | Video poster candidates | Upload a valid video file. | System extracts 3 candidate poster frames at 25%, 50%, and 75% video duration; renders them as selectable thumbnail cards in the modal with a green checkmark on the selected poster; auto-selects candidate 1. | `tmp/catalog/products/media/25-video-poster-candidates.png` |
| **4.26** | Video Poster Candidate Pruning on Save | Candidate frame storage cleanup | Upload video with 3 generated candidates; select candidate 2; click "Add Media" / "Save Media". | Upon saving, unselected candidate frames (cand-1 and cand-3) are purged from storage; `posterCandidates` column is trimmed to `[posterKey]` (or empty array if custom URL), preventing permanent orphan leaks. | `tmp/catalog/products/media/26-poster-candidate-pruning.png` |
| **4.27** | Responsive Image Variants Rendering (AVIF/WebP/JPEG) | `<ResponsiveImage>` & `<picture>` markup | Inspect image cards and inspection modal DOM elements for an uploaded image. | Renders semantic `<picture>` tag with `<source type="image/avif">`, `<source type="image/webp">`, and fallback `<img>` with `srcSet` and responsive `sizes` attribute; pre-existing images without variants omit `srcSet`/`sizes` cleanly. | `tmp/catalog/products/media/27-responsive-image-markup.png` |
| **4.28** | Duplicate FileKey Conflict Protection | Internal storage key collision | Attempt to save two media assets with the identical internal storage key (`product/{ownerId}/{filename}`). | Backend catches PostgreSQL partial unique index violation on internal keys and returns 409 `MEDIA_FILE_KEY_CONFLICT` (*"A media asset with this file key already exists"*); external URLs remain unconstrained. | `tmp/catalog/products/media/28-duplicate-filekey-conflict.png` |
| **4.29** | Single-File Dropzone Multi-Drop Guard | `MediaFormModal` dropzone multi-drop | Drag & drop or select $>1$ file into the single-file dropzone. | Displays explicit error message `"Only one file can be uploaded at a time. Please select a single file."` under the dropzone and blocks upload; avoids silently dropping files $2 \dots N$. | `tmp/catalog/products/media/29-single-file-drop-guard.png` |
| **4.30** | EXIF & Location Metadata Stripping & Auto-Orientation | Original image privacy & orientation | Upload an image carrying EXIF orientation and GPS metadata; upload multi-frame animated GIF. | Sharp pipeline auto-orients based on orientation tag and strips all EXIF/GPS/device metadata before saving original file to disk/S3; animated GIFs pass `{ animated: true }` preserving all frame pages; standalone script `pnpm --filter @shopnetic/workers media:backfill-exif` backfills existing catalog images. | `tmp/catalog/products/media/30-exif-stripping-auto-orientation.png` |
| **4.31** | Video Resolution Cap Enforcement (1080p / 1920px max dimension) | Video upload resolution check | Upload a video with resolution exceeding 1080p (longer edge $> 1920\text{px}$, e.g. 4K 3840x2160 or vertical 2160x3840) via single or bulk uploader. | Single-file and bulk uploaders preflight client-side video dimensions (`readVideoMetadata`), rejecting with localized 422 error; sync API upload and async worker probe reject with 422 `MEDIA_VIDEO_RESOLUTION_EXCEEDED` (*"Video resolution exceeds the 1080p limit"*), unlinking/purging the file from storage and setting `status = 'rejected'`. | `tmp/catalog/products/media/31-video-resolution-exceeded.png` |
| **4.32** | Client-Side Responsive Variant Polling & Live Refresh | Dynamic `<ResponsiveImage>` variant sync | Add a new image asset to a product in the media gallery. | Image card is immediately added to the gallery; client initiates an extended polling sequence (2s, 5s, 9s, 14s, 20s, 26s) until the BullMQ worker generates the 18 responsive variants, updating the card in-place so `<picture>` `<source>` tags render without a page reload or dialog reopen. | `tmp/catalog/products/media/32-client-variant-live-polling.png` |
| **4.33** | Per-Product Media Asset Cap (100 assets limit) | Media capacity bounds & UI guard | View media gallery header with asset count; reach 100 media assets; attempt to add a 101st asset via API. | Gallery toolbar displays live counter (`{count} / 100 media assets`); at 100 assets, "+ Add Media" button is disabled with tooltip *"Maximum limit of 100 media assets reached for this product."*; backend rejects creation attempts beyond 100 with 422 `MEDIA_LIMIT_EXCEEDED`. | `tmp/catalog/products/media/33-per-product-media-cap.png` |
| **4.34** | Typed Image Categories (`imageType`) & Atomic Swap | `MediaFormModal` image type & card badges | Select an image type (`Main Image`, `Infographic`, `Lifestyle`, `Size Chart`, or `Standard / None`); save asset; click "Set as Main" on untagged image cards; inspect badges and cover derivation. | Image card displays localized badge (`Main`, `Infographic`, `Lifestyle`, `Size Chart`); clicking "Set as Main" on an untagged image sets `imageType: 'main'` directly; setting an asset to `Main` atomically clears `imageType = null` from any previous main image on the product in the same transaction; `deriveProductCoverMedia` prioritizes `imageType === 'main'` as the primary cover asset over position 0 or untagged fallbacks. | `tmp/catalog/products/media/34-typed-image-categories.png` |
| **4.35** | Video Poster Responsive Variants (`posterVariants`) | Video card poster rendering | Upload a video or assign a video poster thumbnail. | Worker generates 18 responsive variants for the video poster key into `posterVariants` JSON; video card renders poster via `<ResponsiveImage>` generating semantic `<picture>` with responsive AVIF, WebP, and JPEG source sets instead of a raw single-resolution `<img>`. | `tmp/catalog/products/media/35-video-poster-responsive-variants.png` |
| **4.36** | AWS Rekognition Image Content Moderation | Content moderation pipeline & local mock | Upload an image containing prohibited or inappropriate content (e.g. filename hint `'fail_moderation'` in dev/test, or live Rekognition confidence $\ge 80\%$). | Direct local upload rejects sync with 422 `MEDIA_CONTENT_PROHIBITED` before writing to storage; S3 direct upload purges the object in the BullMQ worker and marks `status = 'rejected'`; Admin UI captures error code and displays localized warning `"Media content contains prohibited or inappropriate material and cannot be uploaded."` anchored under the dropzone; external Rekognition API failures fail open with warnings on both sync and worker paths avoiding blocking legitimate uploads during external outages. | `tmp/catalog/products/media/36-content-moderation-prohibited.png` |
| **4.37** | Multi-File Batch Upload Tray & Concurrency Pool | `BulkMediaUploadModal` multi-file upload | Click **"Bulk Upload"** in media gallery header; drop up to 20 images and videos; observe parallel upload queue and partial error recovery. | Opens multi-file upload drawer/tray with dropzone accepting multiple files; enforces batch cap $\le 20$ and total product cap $\le 100$; queues files with individual progress bars and processes with concurrency pool of 3; preflights video duration and resolution; automatically creates media assets with clean filename-derived alt text; non-blocking error handling displays localized inline errors and per-item Retry button for failed files while successful uploads immediately populate the live gallery; closes cleanly upon completion or confirms abort if uploads remain in flight. | `tmp/catalog/products/media/37-multi-file-batch-upload.png` |
| **4.38** | HTML5 Drag-and-Drop Visual Reordering | `ProductMediaDialog` gallery DnD | Drag any media card by its handle or body; hover over neighboring cards; drop to reorder. | Visual insertion bars (`before` / `after`) indicate exact drop targets; cards remain draggable on the `All` tab and disabled during filtered views or read-only mode; on drop, cards reorder optimistically and persist via `PUT /products/:id/media/reorder`, updating positions in-place and rolling back on error. | `tmp/catalog/products/media/38-drag-and-drop-reorder.png` |
| **4.39** | Multi-Select Selection & Sticky Bulk Action Bar | Multi-selection & bulk mutations | Toggle card checkboxes or click **"Select All"**; view sticky bottom action bar; execute bulk actions ("Clear Tags", "Delete Selected"). | Cards display top-left checkboxes with visual selection rings; toolbar provides "Select All" / "Deselect All" with indeterminate state; selecting 1+ assets reveals sticky bottom action bar with count; "Clear Tags" invokes `deleteMediaTag` for each tag across all selected assets with partial failure tolerance (`Promise.allSettled`); "Delete Selected" prompts via `BulkDeleteConfirmModal` and executes `deleteMedia` across selected assets with partial failure preservation and localized delete error messaging. | `tmp/catalog/products/media/39-multi-select-bulk-actions.png` |
| **4.40** | Per-Category Media Rules & Pre-Activation Enforcement | `CategoryFormModal` & `ProductMediaDialog` & `ProductService` | Configure category media rules (minImages, maxImages, allowVideo, requireSizeChart); open `ProductMediaDialog` on product; add/remove/tag media; attempt activating product before vs after meeting requirements. | `CategoryFormModal` configures `mediaRules` JSON with ancestor taxonomy inheritance; `ProductMediaDialog` renders live guidance checklist banner (`category-media-rules-banner`) displaying warning items when constraints are unmet and switching to green pass badge when satisfied; direct product creation allows draft or active creation without pre-existing media; activating or publishing a product (`status: 'active'`) strictly enforces category rules via `assertCategoryMediaRules`, rejecting unmet states with 422 `MEDIA_RULES_VIOLATED` and succeeding once all requirements are satisfied. | `tmp/catalog/products/media/40-category-media-rules.png` |
| **4.41** | Video Content Moderation & Pending Hold Pipeline | `video-moderation` queue, `VideoModerationProcessor`, `ProductMediaDialog` | Upload a video in single or bulk modal; observe initial pending status and moderation badge; verify background approval vs rejection. | Newly uploaded video is held in `status: 'pending'` and excluded from public/storefront catalog queries; Admin gallery displays `"Moderation pending"` warning badge (`badgePending`); enqueues `video-moderation` BullMQ job; on S3 uses AWS Rekognition `StartContentModeration` and delayed polling `GetContentModeration` with lowered 70% confidence threshold; on local dev / mock mode auto-approves unless filename matches `fail_moderation`/`prohibited`; clean videos promote to `status: 'active'` and trigger live variant polling update; prohibited videos reject with `status: 'rejected'` and purge storage files; AWS API failures and 2-minute timeouts fail open to `active`. | `tmp/catalog/products/media/41-video-content-moderation.png` |
| **4.42** | Blurhash Placeholder Generation & Instant Rendering | `<ResponsiveImage>` & `ImageMagnifier` & `image-variant-processor` | Upload an image or video poster; inspect media cards and zoom magnifier before image completes network transfer; run backfill script. | Worker pipeline downsamples source image to 32px RGBA and generates 4x3 component Blurhash string saved to `media_asset.blurhash`; `<ResponsiveImage>` decodes blurhash into small data-URL canvas background (`data-blurhash-active="true"`) rendering a smooth, instant color placeholder while the high-resolution image loads; placeholder cleanly detaches when `onLoad` fires; standalone script `pnpm --filter @shopnetic/workers media:backfill-blurhash` backfills all existing image and video poster assets. | `tmp/catalog/products/media/42-blurhash-placeholder-rendering.png` |
| **4.43** | Video Adaptive-Bitrate Transcoding (HLS + DASH) | `video-transcode` queue, `VideoTranscodeProcessor`, `<VideoPreviewModal>` | Upload video to product media gallery; wait for moderation approval (`active`); observe BullMQ worker transcode job; verify HLS master playlist, variant playlists, DASH manifest, and adaptive playback in preview modal. | On promotion to `active`, video enqueues `video-transcode` job with `concurrency: 2`; native ffmpeg encodes 4-rendition ladder (240p, 480p, 720p, 1080p) capped at source resolution; outputs master playlist (`master.m3u8`), individual rendition playlists, `.ts` segments, and DASH manifest (`manifest.mpd`) under `product/{ownerId}/stream/{assetId}/`; updates `streaming_manifests` JSON; `ProductMediaDialog` card displays green `HLS` badge; `VideoPreviewModal` description renders `HLS/DASH •` and video player binds HLS stream source with progressive MP4 fallback. | `tmp/catalog/products/media/43-video-adaptive-streaming.png` |
| **4.44** | Status Gating for Representative Media (Main, Cover, Variant Lead) & Rejection Demotion | `ProductMediaDialog` & `MediaService` & `media-validation-processor` & `video-moderation-processor` | Attempt setting rejected asset as Main via UI or API; update active featured asset (Main, Infographic, Lifestyle, Size Chart) to rejected; inspect Cover and Variant Lead derivation with rejected assets; verify worker auto-rejection clears imageType; flip status Active → Rejected → Active in unsaved edit session. | UI hides "Set as Main" button for non-active images and disables curatorial options in `MediaFormModal` when status is not active (auto-clearing to `none` if switched, with unsaved round-trip restoration back to initial `imageType` if status is toggled back to `active` without manual edits); API rejects `imageType: 'main'` on non-active assets with 422 `VALIDATION_ERROR`; updating an active asset's status to non-active (`rejected`) automatically clears `imageType: null` (covering `main`, `infographic`, `lifestyle`, `size_chart`), and any mutation on a rejected asset self-heals legacy non-null `imageType` to `null`; all automated background rejection call sites (`media-validation` and `video-moderation` processors) explicitly clear `imageType: null`; `deriveProductCoverMedia` and `deriveVariantLeadMediaMap` strictly filter to `status === 'active'`, ensuring rejected or pending assets never serve as Product Cover or Variant Lead photos. | `tmp/catalog/products/media/44-status-gated-representative-media.png` |
| **4.45** | Kind Toggle in Add Media & Field Restoration | `MediaFormModal` kind switcher | In Add Media modal, enter video `fileKey`, `posterKey`, and `durationS`; click "Image" kind button; verify fields are auto-cleared; click "Video" kind button; verify all 3 fields are restored; test reverse direction with image `fileKey`; test manual typing invalidating the snapshot. | Switching between Image and Video kinds in Add Media form auto-clears incompatible fields (video clears fileKey, posterKey, duration; image clears fileKey) while snapshotting the typed inputs; toggling back without intervening edits restores all cleared inputs seamlessly; typing new values in the active kind invalidates the snapshot so manual input is never clobbered. | `tmp/catalog/products/media/45-kind-toggle-field-restoration.png` |

---

#### Group 5: Offers, Multi-Warehouse Stock & Buy-Box Management

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **5.1** | Offers Dialog Overview & Responsive Mobile Card View | `ProductOffersDialog` | Open row menu on product; click "Offers & Stock"; inspect on desktop (1440px) vs mobile (<640px). | Desktop: displays product title, variant tabs with offer counts, Buy-Box winner summary card, and offers table. Price cell stacks vertically (`$16.99` sale price → strikethrough regular price → green Sale badge); Stock cell stacks vertically (Available count → on-hand in parens → warehouse count → Backorder Available badge). Mobile (<640px): table transforms to responsive Card View showing seller, buybox badge, stacked prices, condition, stock summary, and full-width action buttons. | `tmp/catalog/products/offers/01-offers-dialog-overview.png` & `tmp/catalog/products/offers/01b-offers-mobile-card-view.png` |
| **5.2** | Multi-Offer Variant Competition & Strict Single-Winner Derivation | Variant tabs & Buy-Box card | Click variant tab with competing offers (e.g. `TEE-BLK-M`); update competing offers live. | Winner badge is derived strictly from `buybox?.winningOfferId === offer.id`, guaranteeing mathematically that at most one listing displays the "Winner" badge at any instant (preventing stale snapshot multi-winner bugs). Competing offers display neutral "Competing" badge. Summary card displays winner seller, price, range, and competing seller count. | `tmp/catalog/products/offers/02-offers-variant-buybox-competing.png` |
| **5.3** | Empty Buy-Box State | Diagnostic card (empty) | Click variant tab with zero offers. | Card gracefully displays empty diagnostic state: *"No Buy-Box Winner — No active in-stock offers are currently competing for this variant."* | `tmp/catalog/products/offers/01-offers-dialog-overview.png` |
| **5.4** | Create Seller Offer Modal with Searchable Combobox & Numeric Hardening | `OfferFormModal` | Click **"Add Offer"** button in dialog header. | `OfferFormModal` opens with searchable `SellerCombobox` (`role="combobox"`, live name/handle/legalName filtering, 1P/3P badges), variant picker, listing price input, promotional sale dates, handling days (0–30), order limits, and initial warehouse allocation. Price and Sale Price inputs use `type="text" inputMode="decimal"` allowing seamless cursor placement before and after decimal point without wiping input. Max Order Qty validates with distinct messages for minimum (`maxQtyMin`: 'at least 1') and maximum (`maxQtyMax`: 'cannot exceed 999,999'). | `tmp/catalog/products/offers/03-create-offer-modal.png` |
| **5.5** | Offer Form Minor Unit Calculation & Decimal Cursor Flexibility | Price formatting & cents math | Type `1.99`, move cursor between `1.` and `99` to type `9` (resulting in `19.99`); enter sale price (`$16.00`), promotional dates, handling days (2), initial stock (25). | Inputs allow arbitrary cursor placement before and after decimal point; 2-decimal-place cap prevents 3rd decimal digit; minor units convert to cents (`$19.99` -> `1999`) on submit; validation enforces positive prices and sale price strictly less than list price. | `tmp/catalog/products/offers/03b-create-offer-modal-filled.png` |
| **5.6** | Multi-Warehouse Stock Modal & Column Baseline Alignment | `StockAdjustModal` & `ProductOffersDialog` | Click "Adjust Stock" on an offer row; inspect input alignment and date constraints; verify behavior on archived/pending products. | Multi-warehouse modal displays on-hand, reserved, safety stock, backorder switch, and restock ETA. Column headers use `min-h-[2.5rem] flex flex-col justify-end` guaranteeing uniform vertical baseline alignment across all 4 column types. Restock ETA date input enforces `min={today}` preventing past dates. Warehouse list strictly filtered to offer's seller. On archived/pending products, "Adjust Stock" and offer mutation buttons are hidden; backend rejects with 409 (`PRODUCT_PARENT_ARCHIVED`/`PRODUCT_IN_REVIEW`). | `tmp/catalog/products/offers/04-stock-adjust-modal.png` |
| **5.7** | Register New Warehouse with Searchable Seller Combobox | `WarehouseFormModal` | Click **"New Warehouse"** in dialog header without preselected seller, or from inside Stock Adjust modal with preselected seller. | When launched without seller context, renders searchable `SellerCombobox` with validation (`err.sellerRequired`); when launched from stock adjustment, locks to offer seller and renders seller-specific subtitle; responsive address grid (`grid-cols-1 sm:grid-cols-2`). | `tmp/catalog/products/offers/05-new-warehouse-modal.png` |
| **5.8** | Soft Delete Offer with Undo Toast & Tab Preservation | `useSoftDeleteWithUndo` (Offers) | Click "Delete Offer" (`Trash2` icon) on a competing listing; switch variant tabs or wait 20s and click Undo. | Offer row is immediately hidden, Buy-Box recalculates; localized undo toast with a `TimerBar` progress countdown appears; resync preserves active variant tab without resetting view back to tab 0 or snapping back on deep-link; delayed Undo callback refreshes Buy-Box for the live active variant. | `tmp/catalog/products/offers/06-offer-soft-delete-undo-toast.png` |
| **5.9** | Restore Offer via Undo | Undo toast action | Click "Undo" on the soft-delete notification toast. | Offer is seamlessly restored to the live table, status badge re-evaluates, and success confirmation is displayed. | `tmp/catalog/products/offers/07-offer-restored-success.png` |
| **5.10** | Deep-Link Direct Mount | Deep-link routing (`useHighlightTarget`) | Navigate to `?target=<productId>&action=offers`. | Deep-link routing automatically opens the Offers modal for the targeted product on initial page mount without user clicks. | `tmp/catalog/products/offers/08-deep-link-offers-open.png` |
| **5.11** | Mobile Responsive Viewport & Icon-Only Action Buttons | Responsive modal layout | Emulate mobile viewport (390×844). | Horizontally scrollable variant tabs, responsive header buttons, and stacked metadata adapt cleanly to mobile screens. In mobile card view, action buttons ("Adjust Stock", "Edit Offer", "Delete Offer") render uniformly as compact icon-only buttons (`h-8 w-8 p-0`) with descriptive ARIA labels, eliminating awkward line wrapping. | `tmp/catalog/products/offers/09-offers-mobile-responsive.png` |
| **5.12** | Promotional Sale Window Expiration | Buy-Box price evaluator | Inspect Buy-Box for an offer where current time is outside active promotional window (`saleStartsAt <= now <= saleEndsAt`). | Algorithm validates promotional dates and falls back to regular listing price (`priceMinor`) outside window; promotional sale badge and strikethrough are omitted. | `tmp/catalog/products/offers/02-offers-variant-buybox-competing.png` |
| **5.13** | Zero-Stock Backorder-Tolerant Winner & Stock Cell Badge | Backorder Buy-Box selection & offers table | Competing offer has 0 available on-hand stock but allows backorders (`Stock.backorder = true`) at lowest price. | Algorithm qualifies the listing under `totalAvailable > 0 || backorder` (evaluating `o.stocks.some(s => s.backorder)`); offer wins the Buy-Box; offers table stock cell displays neutral "Backorder Available" badge when any warehouse allows backorders. | `tmp/catalog/products/offers/02-offers-variant-buybox-competing.png` |
| **5.14** | OCC, Clean Save Bypass, Discard Confirmation & Zero Full-Reload | `OfferFormModal` / `StockAdjustModal` | Save clean form without changes; attempt closing dirty form; trigger 409 conflict; inspect network requests on save. | Clean save skips backend mutation and closes immediately; dirty form close shows `ConfirmDialog(tone="danger")`; 409 conflict marks `hadConflictRef` and calls `onConflict` callback upon dismiss, triggering silent background `loadBuybox` without parent dialog unmount; mutations update local state directly and eliminate redundant full-list `listProductOffers` reloads. | `tmp/catalog/products/offers/03-create-offer-modal.png` & `04-stock-adjust-modal.png` |
| **5.15** | Responsive Stock Modal Header Layout | `StockAdjustModal` | Open stock adjustment modal on mobile viewport (<768px). | Modal header stacks title, description, and head metadata (SKU • condition • Total Available) first, with the "+ Add warehouse" action button positioned below metadata across full width, preventing overlap or squeezed titles. | `tmp/catalog/products/offers/04-stock-adjust-modal.png` |
| **5.16** | Warehouse Auto-Selection, Fallback Placeholder & Secondary Legal Name | `OfferFormModal` / `SellerCombobox` | Open offer creation modal for seller with warehouses vs without warehouses; search seller by legal name. | If seller has one warehouse, auto-selects it; if multiple, prompts selection; if zero warehouses, select trigger is disabled showing placeholder *"No warehouses found"* with helper text. `SellerCombobox` displays distinct legal name as secondary confirmation text under shop display name when they differ, visually confirming search-by-legal-name queries (e.g. "No Warehouse Trading Co."). | `tmp/catalog/products/offers/ui-offer-warehouse-autoselected.png` & `ui-offer-warehouse-dropdown.png` |
| **5.17** | Currency Prefix Padding, Submit-Only Validation & No-Validate Form | `OfferFormModal` | Select multi-char currency (CAD, AUD, CHF, CN¥, SG$, NZ$, MX$, BRL); type in inputs before submit; submit invalid values. | Form applies `noValidate` preventing native browser constraint tooltip popups; inputs dynamically adjust left padding (`pl-12` for 3-char symbols like `CA$`, `pl-9` for `R$`, `pl-7` for `$`) preventing prefix-digit collision; validation is configured with `mode: 'onSubmit', reValidateMode: 'onSubmit'` ensuring inline errors only appear on submit click rather than firing while typing. | `tmp/catalog/products/offers/03-create-offer-modal.png` |
| **5.18** | Numeric Keystroke Hardening & Deferred Submit Validation on Stock Adjust | `StockAdjustModal` | Type alphabet characters, decimal points, or negative signs into on-hand or safety stock inputs; edit inputs before saving. | `integerKeyDownHandler` and `integerPasteHandler` intercept invalid keystrokes; input removes native `min` constraints to avoid browser tooltip blocking; row validation defers inline errors until "Update Stock" is clicked, preventing distracting error flickers during active typing. | `tmp/catalog/products/offers/04-stock-adjust-modal.png` |
| **5.19** | Submit-Only Validation & Address Sanitation on Warehouse Registration | `WarehouseFormModal` | Type in country code or address inputs before submit; submit warehouse with missing or invalid fields. | Form applies `noValidate` and `mode: 'onSubmit', reValidateMode: 'onSubmit'`; typing a 1-character country code (e.g. 'U') does NOT trigger on-type error popups while typing; full validation runs upon clicking "Create Warehouse", rendering localized inline field errors across seller picker and address inputs; uppercase sanitization applies on blur/change. | `tmp/catalog/products/offers/05-new-warehouse-modal.png` |
| **5.20** | Responsive Table/Card Breakpoint & Stock Cell Right-Alignment | `ProductOffersDialog` | Emulate viewport between 640px and 768px (e.g. tablet portrait); inspect stock level metrics in mobile card view. | Dialog raises responsive card breakpoint to `<768px` (`md:hidden`), avoiding cramped horizontal scrollbars on medium screens; stock level cell in mobile card view uses `text-right` and `items-end`, cleanly separating price and stock metric stacks. | `tmp/catalog/products/offers/10-offers-md-card-view.png` |
| **5.21** | Genuine Server-Side Debounced Search & Keyset/Offset Pagination | `ProductOffersDialog` / `OfferService` | Open variant with >30 competing offers (e.g. `TEE-BLK-M`); type multi-word query into search; click "Load more offers". | Dialog fetches per-variant offer counts (`/products/:id/counts`) for accurate tab badges; variants with >30 offers display a search input; 250ms debounced search dispatches genuine backend queries (`?q=...&limit=30`); server executes multi-word token matching across seller `displayName` and `legalName`; "Load more offers" appends the next page using server-provided offset cursor (`rankedNextCursor`), eliminating client-side slicing. | `tmp/catalog/products/offers/11-offers-pagination-search.png` |
| **5.22** | Searchable Seller Combobox Cursor Pagination & Approved-Only Filter | `SellerCombobox` | Search sellers in New Warehouse and Create Offer modals; scroll listbox down; test ArrowDown navigation at boundary. | Combobox queries server with debounced `q` search (`useDebouncedSearch`) and cursor pagination via `useScrollLoad` (`listSellersPage({ limit: 50 })`); auto-detects `max-h-56` listbox container as scroll root; appends subsequent pages via sentinel intersection observer with bottom spinner without duplicating rows; merges with known/selected sellers; strictly filters to `status: 'approved'`; ArrowDown clamps at the boundary of loaded items; listbox uses `e.stopPropagation()` ensuring smooth wheel scroll without trapping. | `tmp/catalog/products/offers/12-seller-combobox-approved.png` |
| **5.23** | Warehouse Registration Country Combobox & Postal Code Validation | `WarehouseFormModal` | Select country from combobox; type address and postal code; submit form. | Replaces free-text input with searchable `CountryCombobox` backed by `COUNTRIES` list; reorders fields (Country → Address Line 1/2 → City & State → Postal/ZIP); validates postal code format via `isValidPostalCode`; enforces string length bounds on all address fields (`WAREHOUSE_LINE1_MAX`, etc.) on both frontend and backend. | `tmp/catalog/products/offers/13-warehouse-country-postal.png` |
| **5.24** | Shared DatePicker with Modern Calendar & Time Selector | `DatePicker` (`@shopnetic/ui`) | Select promotional sale start/end dates in `OfferFormModal` and restock ETA in `StockAdjustModal`. | Replaces native `type="date"` and `type="datetime-local"` controls with custom accessible `DatePicker` component; renders calendar icon on the right, custom month navigation, day grid, optional time selectors (`showTime`), and allows direct keyboard typing/pasting with instant state synchronization; fully localized via `Intl.DateTimeFormat(locale)` with customizable labels. | `tmp/catalog/products/offers/14-datepicker-calendar-popover.png` |
| **5.25** | Tooltip Field Hints, Full Error Visibility & Neutral Save Feedback on Stock Adjust | `StockAdjustModal` | Hover over label info icons; trigger validation errors; click Update Stock without modifying fields. | Field hints are housed in accessible `<Tooltip>` popovers via info icons next to labels, freeing space for validation errors to wrap in full without `line-clamp-1` clipping; clicking "Update Stock" with no changes displays neutral "No changes to save" state without claiming fake saves. | `tmp/catalog/products/offers/15-stock-adjust-tooltips-neutral.png` |
| **5.26** | Field Hardening & Boundary Validation Across Catalog Forms | `OfferFormModal` & `StockAdjustModal` | Enter values exceeding limits into on-hand, safety stock, min order qty, initial stock, or price fields. | Enforces `STOCK_UNITS_MAX = 999_999` and `OFFER_QTY_MAX = 999_999` with distinct localized messages; enforces `OFFER_PRICE_MAX_MINOR = 99_999_900n` ceiling on list and sale prices; mirrors all bounds between frontend Zod schemas and backend contracts. | `tmp/catalog/products/offers/16-field-hardening-validation.png` |
| **5.27** | Buy-Box Candidate Currency Scoping & Range Normalization | `BuyboxService` | Compute buybox on variant with competing offers across multiple currencies (e.g. USD and JPY or CAD). | Buy-Box candidate pool is strictly scoped to the variant product's catalog reference currency (`product.currency ?? 'USD'`), or dominant qualifying currency; candidates outside the target currency are excluded from winner contention, preventing unnormalized raw minor-unit comparisons (e.g. 500 JPY vs 1000 USD cents); Buy-Box price range (`minPriceMinor` / `maxPriceMinor`) is computed strictly in that target currency. | `tmp/catalog/products/offers/17-buybox-currency-range.png` |
| **5.28** | Infinite Scroll Sentinel & Responsive Card Breakpoint on Offers Dialog | `ProductOffersDialog` | Emulate viewport between 768px and 1024px; scroll offers list to bottom on variant with >30 offers. | Responsive card breakpoint raised to `<1024px` (`lg:hidden`), rendering mobile card view on all screens below 1024px to prevent horizontal table clipping; search input icon collision resolved with `pl-9`; offers list automatically appends pages via scroll sentinel (`IntersectionObserver` with rootMargin) without requiring manual button clicks. | `tmp/catalog/products/offers/18-offers-infinite-scroll-sentinel.png` |
| **5.29** | Keyboard Navigation & Auto-Scroll Across Comboboxes | `SellerCombobox`, `CountryCombobox`, `CategoryCombobox`, `BrandCombobox` | Focus search input in combobox popover; press ArrowDown/ArrowUp, Enter to select, Escape to close; mouse over options. | ArrowDown/ArrowUp moves active highlighted option and automatically scrolls it into view (`scrollIntoView({ block: 'nearest' })`); Enter selects active item and closes popover; Escape cancels; hover synchronizes highlight index; includes "None (unbranded)" option in `BrandCombobox`. | `tmp/catalog/products/offers/19-combobox-keyboard-navigation.png` |
| **5.30** | Date Validation, Past-Date Floor & Default Unselected Seller | `OfferFormModal` / `StockAdjustModal` | Enter invalid date strings or past restock ETA; open offer creation modal. | Enforces valid ISO date strings (years 1970–2100) on `saleStartsAt`, `saleEndsAt`, and `restockEta` with inline error *"Enter a valid date."*; enforces `target >= today` past-date floor on a new or changed `restockEta` with *"Restock ETA date cannot be in the past."* (backed by `RESTOCK_ETA_PAST` 422 error); a saved ETA that has since passed can stay while on-hand or safety stock is saved; create offer modal defaults `sellerId` to empty ("Select seller…") preventing accidental auto-assignment. | `tmp/catalog/products/offers/20-date-validation-past-floor.png` |
| **5.31** | Multi-Seller Word-Break Search & Unconditional SearchBox Rendering | `ProductOffersDialog` | Open "Offers & Stock" dialog on a product variant; search for multiple sellers (e.g. "nordic har" or exact "Beta Store"); inspect on variants with both few (<30) and many (>30) offers. | Search input renders unconditionally whenever viewing offers for a variant (no >30 threshold); uses `SearchInput` with clear button; backend `OfferService.list` executes SQL-native blended ranked search with `buildTokenSearch` joining `inventory.offer` with `seller.seller` and `seller.shop`, ordering by `${scoreSql} DESC, o.price_minor ASC, o.id ASC` directly in PostgreSQL before `LIMIT` and `OFFSET`, eliminating arbitrary candidate truncation; awards score bonuses for exact/phrase matches while returning and ranking all matching offers without erasing cross-seller results. | `tmp/catalog/products/offers/15-offers-multi-seller-search.png` |
| **5.32** | Handling Days Limit | `OfferFormModal` | Enter 6 in Handling Days and save; then 0 and 5. | 6 shows "Handling days must be between 0 and 5." and sends nothing; 0 and 5 save. | not run |

---

#### Group 6: Catalog Review Queue, Shadow Versioning & Diff Governance

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **6.1** | Review Queue Navigation & Consolidated Filters Popover Toolbar | `ReviewQueueList` (`/catalog/review-queue`) | Navigate to `/catalog/review-queue`; inspect header, subtitle, search input on left, and Filters button on right. | Displays dynamic `PageHeader` tracking the selected tab ("Review Queue - Pending", "- Approved", "- Rejected", "- Cancelled", "- All"), with reactive count badge located directly under the page title as `Pending - <pendingCount>` (e.g. "Pending - 2", capped at "9+" past 9) always fixed with "Pending" text and reflecting the global pending drafts count across all tabs; `SearchInput` on the left, and "Filters" button with `SlidersHorizontal` icon on the right; default filter is "Pending review"; desktop table displays a clean 5-column layout (`Product`, `Owner Type`, `Proposed By & At`, `Status`, `Actions`), omitting the wide `changedFields` column to prevent horizontal ballooning when multiple attributes change; lists owner entity, product title/slug, proposed by attribution, and "Review changes" action button. | `tmp/catalog/review-queue/01-review-queue-pending-tab.png` |
| **6.2** | Consolidated Filters Popover (Status & Owner Type) & Clear Filters | Filters Popover (`ReviewQueueList`) | Click "Filters" button; inspect stacked Draft status and Owner type Selects; select "Approved" or "Offer"; click "Clear filters". | Popover panel opens without blocking backdrop; selecting Draft status ("Pending review", "Approved", "Rejected", "Cancelled", "All drafts") or Owner type ("All types", "Product", "Offer", "Stock") immediately updates query and URL via `useUrlParamsSync`; non-default filters reveal a single "Clear filters" button on the toolbar (mirroring `audit-log.tsx` 1:1); clicking "Clear filters" resets back to default pending status; URL filter parameters survive browser page loads and deep links via lazy state initialization. | `tmp/catalog/review-queue/02-review-queue-approved-tab.png`, `03-review-queue-rejected-tab.png`, & `03b-review-queue-cancelled-tab.png` |
| **6.3** | Debounced Token Search Across Review Items | Search input (`ReviewQueueList`) | Type search query (e.g. "Cotton" or slug) into the filter bar. | 250ms debounced PostgreSQL `buildTokenSearch` executes ranking over `title_i18n->>'en' || ' ' || slug` without UI freezing or duplicate queries; matches across product titles and slug keys; maintains current status and owner type filter scoping. | `tmp/catalog/review-queue/04-review-queue-search-filter.png` |
| **6.4** | Deep-Link Spotlight Highlighting (`?target=<id>`) | Deep-link routing (`useHighlightTarget`) | Navigate to `/catalog/review-queue?target=<draftId>`. | Deep-linked draft is fetched with high priority, pinned to the top of the table with amber highlight tint regardless of current pagination cursor or sort order; avoids row duplication. | `tmp/catalog/review-queue/09-spotlight-target.png` |
| **6.5** | Side-by-Side Diff Modal Inspection & Entity Name Resolution | `ShadowDraftDiffModal` | Click "Review changes" (pending) or "View diff" (historical) on a draft row with brand or category changes. | Modal opens displaying product title, slug, proposer attribution, and submission timestamp; diff table displays Field label, fieldPath (including flattened dotted paths for nested attributes), Tier badge, Live catalog value (with strikethrough), and Proposed value in emerald tint; `brandId` and `categoryId` foreign keys resolve to human-readable entity display names (e.g. "Nike" → "Adidas") on both sides with graceful fallback to raw UUIDs if deleted; "Pending" decision button uses distinct calm amber styling. | `tmp/catalog/review-queue/05-diff-modal-inspect.png` |
| **6.6** | 3-Tier Sensitivity Badges & Risk Mapping | Diff table badges | Inspect changed fields in `ShadowDraftDiffModal`. | High-risk Tier 3 attributes (title, brand, category, slug, currency, condition, price spike $\ge 30\%$) display red `Tier 3 (High)` badge; Tier 2 (description, spec, conditionNotes) display amber `Tier 2 (Medium)` badge; Tier 1 display muted `Tier 1 (Low)` badge. | `tmp/catalog/review-queue/05-diff-modal-inspect.png` |
| **6.7** | 3-State Per-Field Partial Approval & Quick Actions | `ShadowDraftDiffModal` per-field toggles & footer actions | Open pending diff modal; click header "All ✓", "Reset", or "All ✗"; click individual row buttons `[✓ Approve | — Pending | ✗ Reject]`. | Header quick actions toggle all fields to approved, undecided, or rejected; per-row buttons toggle individual field decisions; footer displays dynamic `Apply Decisions (X approved · Y pending · Z rejected)` with responsive text wrapping (`whitespace-normal h-auto py-2 break-words`) preventing horizontal overflow/clipping past the dialog edge; unselected/undecided fields stay omitted from payload and remain pending in the draft per Decision 9. | `tmp/catalog/review-queue/06-diff-modal-partial-toggles.png` |
| **6.8** | Atomic Live-Row Application on Partial Approval | Partial approval submission | In diff modal with multiple changed fields (e.g. `titleI18n`, `slug`), approve `titleI18n`, leave `slug` pending, and click "Apply Decisions". | Approved field (`titleI18n`) merges atomically into the live catalog row in PostgreSQL; the draft row's snapshot retains only the undecided field (`slug`) with status remaining `pending_review`; success toast confirms partial approval; list refreshes. | `tmp/catalog/review-queue/06-diff-modal-partial-toggles.png` |
| **6.9** | Full Approval & Buy-Box Recalculation | "Approve All" action | In diff modal with pending product or offer changes, click **"Approve All"**. | All proposed attributes merge into the live row; Buy-Box is automatically recalculated via `BuyboxService.recalculate` for offers/products; draft status transitions to `approved` with `appliedAt` timestamp; outbox event `catalog.draft_approved` is emitted; modal closes with success toast. | `tmp/catalog/review-queue/07-approve-action-toast.png` |
| **6.10** | Rejection Reason Mandatory Validation & Rejection Flow | "Reject All" action & validation | Click "Reject All" without entering a reason; enter reason and submit. | Halts submission and highlights error: *"A rejection reason is required when rejecting proposed changes."*; upon entering reason (e.g. "Misleading title") and optional note, transitions draft status to `rejected`, records `rejectionReason` and `lastReviewNote`, leaves live catalog row completely untouched, and emits `catalog.draft_rejected`. | `tmp/catalog/review-queue/08-rejection-flow.png` |
| **6.11** | Offer Price Spike ($\ge 30\%$) Review Diversion | `OfferService.update` | Propose an offer price increase of $\ge 30\%$ (e.g. $16.03 \to $32.00, +100%); propose a routine $< 30\%$ change ($16.16 \to $17.00, +5%). | Routine $< 30\%$ change applies immediately to the live offer (`shadowDraft: null`); price spike $\ge 30\%$ is classified as Tier 3 and diverted to `catalog.product_shadow_draft` with `ownerType: 'offer'`, while routine fields apply live; live `priceMinor` remains untouched until admin review approval. | `tmp/catalog/review-queue/01-review-queue-pending-tab.png` |
| **6.12** | Stock Operational Auto-Apply & Scaffolding Invariant | `StockService.update` | Update on-hand count, safety stock, backorder, or restock ETA on an offer. | `StockService` executes classification via `classifyStockUpdate`; by explicit blueprint design, all stock fields are classified as Tier 1 and auto-apply immediately to live inventory with `shadowDraft: null`; architectural review diversion hooks are in place and verified inert unless future Tier-2/3 stock attributes are added. | `tmp/catalog/review-queue/01-review-queue-pending-tab.png` |
| **6.13** | Proposer Transactional Email Delivery | Review moderation mailer (`MailQueueService`) | Approve, reject, or partially approve a shadow draft. | Transactional email is delivered via `MailQueueService` to the draft proposer's registered account with contextual subject lines: `"Catalog update approved: {title}"` on full approval, `"Catalog update declined: {title}"` when all fields are rejected, `"Catalog update partially approved: {title}"` when some fields are approved and applied live, and distinct `"Some proposed changes for {title} require revision"` when some fields are rejected while others remain pending review; body details approved, rejected, and pending fields using humanized labels ("Brand", "Title", "Slug", etc. via `humanizeFieldLabel`) matching diff modal presentation rather than raw field keys; recorded reason and reviewer notes included; verified in Mailpit webmail sink. | `tmp/catalog/review-queue/07-approve-action-toast.png` |
| **6.14** | Reopened Draft Snapshot Isolation & Resurrection Guard | `upsertShadowDraft` (Decision 1) | Reject a draft with fields A and B; subsequently edit the product proposing only field A. | Draft row is reused and reopened from `rejected` back to `pending_review`; snapshot is replaced exclusively with the new proposed edit (field A); previously-rejected field B is pruned and guaranteed not resurrected into the new review round. | `tmp/catalog/review-queue/01-review-queue-pending-tab.png` |
| **6.15** | Product Soft-Delete / Archive Cascade Cancellation | Soft-delete / Archive live product | Archive an active product that has an active `pending_review` shadow draft. | Soft-delete transaction automatically invokes `cancelPendingDraftsForProduct`; pending shadow draft transitions to `cancelled` status; DB foreign key constraint (`ON DELETE RESTRICT`) integrity is preserved without orphaned review items. | `tmp/catalog/products/09-products-archived-tab.png` |
| **6.16** | OCC Live Entity Drift Protection | `assertFreshness` OCC guard | Admin approves a draft while live product/offer was concurrently edited since proposal. | Draft snapshot records live entity `_baseline` at creation/update; upon approval (`reviewDraft`), `assertFreshness` verifies live attributes match baseline; on drift, request is rejected with 409 `LIVE_ENTITY_DRIFTED` and localized toast warning, preventing silent clobbering of live changes. | `tmp/catalog/review-queue/05-diff-modal-inspect.png` |
| **6.17** | Multi-Field `spec` Deep-Merge & Scaffolding Invariant | `upsertShadowDraft` pending branch | Propose an edit to spec key A (e.g. `material`); then propose an edit to spec key B (e.g. `weight`). | In `existingPending` branch, incoming `spec` sub-keys deep-merge (`{ ...existing.spec, ...incoming.spec }`) rather than replacing the entire dictionary, preserving all proposed attributes; verified via unit test `shadow-draft.service.test.ts`. *Architectural Invariant / Dormant-by-Design*: `spec` is currently classified as Tier 2 (auto-apply live + audit log) and the admin UI does not currently expose a product `spec` editor; the deep-merge logic is verified and in place as dormant infrastructure for when Tier-3 spec governance or seller-facing spec editing is introduced. | `tmp/catalog/review-queue/05-diff-modal-inspect.png` |
| **6.18** | Scroll-Load Sentinel Pagination | `useScrollLoad` sentinel pattern | Scroll down on Review Queue list. | Replaces manual page buttons with shared `useScrollLoad` pattern (`ScrollLoadFooter`, `ScrollLoadSkeleton`, `ScrollLoadError`); smoothly streams subsequent pages as user reaches the sentinel. | `tmp/catalog/review-queue/01-review-queue-pending-tab.png` |
| **6.19** | Responsive Mobile Cards & Stacked Actions | Mobile viewport `< 1024px` | View Review Queue list and Diff Modal on mobile screen (375x812). | Desktop tables collapse cleanly into responsive mobile cards (`lg:hidden space-y-3`), chips and timestamps wrap naturally, and modal footer buttons stack vertically (`flex-col sm:flex-row`) with multi-line text wrapping preventing horizontal clipping. | `tmp/catalog/review-queue/12-review-queue-mobile-cards.png` & `13-diff-modal-mobile-cards.png` |
| **6.20** | Context-Aware Review Diversion Toasts | Product & Offer form modals | Edit a product or offer with high-risk changes diverting to shadow review. | Form submit handler inspects response payload `shadowDraft`; if present, displays distinct `"Submitted for review"` toast copy rather than generic `"Updated successfully"`. | `tmp/catalog/review-queue/01-review-queue-pending-tab.png` |
| **6.21** | All-Reject Per-Field Review & Partial Rejection Pruning | `ShadowDraftDiffModal` per-field decisions & `ShadowDraftService.reviewDraft` | In diff modal with per-field decisions, reject subset of fields leaving others pending, or reject 100% of proposed fields via per-field toggles. | When a subset of fields is rejected, `action: 'partial'` prunes rejected fields from draft snapshot leaving remaining fields pending without touching live catalog entity; when 100% of fields are rejected, modal self-corrects to `action: 'reject'` and transitions draft to `rejected`; mandatory rejection reason validation is strictly enforced. | `tmp/catalog/review-queue/08-rejection-flow.png` |
| **6.22** | Outbox Relay & Domain Event Consumer Reliability | Outbox Relay (`OutboxRelay`) & `domain-event-processor` | Admin approves, rejects, or partially approves shadow draft; outbox row is polled by worker relay. | Outbox row is picked up by `OutboxRelay` via `FOR UPDATE SKIP LOCKED`, dispatched to BullMQ `QueueName.DOMAIN_EVENTS` (`domain-events`), and marked `published_at`; `domain-event-processor` consumes event as pure telemetry/projection sink without duplicate email dispatch (strict no-mail policy). | `tmp/catalog/review-queue/07-approve-action-toast.png` |

---

#### Group 7: Network, Loading & Resiliency Tests (CDP & Synthetic Faults)

*(Executed via Chrome DevTools Protocol network interception or `.env` dev flags, restoring flags back to zero/empty upon completion)*

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **7.1** | Initial Mount Loading Skeletons | Inject 1500ms delay (`DEV_RESPONSE_DELAY_MS=1500` or `x-debug-delay: 1500`). | `ScrollLoadSkeleton` pulses smoothly during the delay window; zero layout jump or content popping. | `tmp/catalog/products/offers/resiliency/res-01-offers-loading-skeletons.png` |
| **7.2** | Tab Switch Skeleton Reset | Inject 1000ms delay and switch tabs (e.g. Active -> Draft). | Stale rows instantly unmount and transition into skeleton pulse; prevents frozen or ghost rows. | `tmp/catalog/products/resiliency/r01-tab-switch-transition.png` |
| **7.3** | Search Debouncing Latency | Rapid keyboard typing into search input. | Queries are debounced by 250ms; cancels in-flight fetches without out-of-order race conditions. | `tmp/catalog/products/resiliency/r02-debounced-search-result.png` |
| **7.4** | Double-Click & Double-Submit Guard | Inject 1500ms delay on mutation endpoints (`POST /offers`, `POST /variants`). | Save button enters disabled state with inline `Spinner` and `aria-busy="true"`; prevents duplicate submissions. | `tmp/catalog/products/offers/resiliency/res-02-offers-submit-spinner-disabled.png` |
| **7.5** | Synthetic Server 500 Fault | Inject 500 status (`DEV_FAULT_STATUS=500` or `x-debug-fault: 500`). | UI catches RFC-9457 error envelope gracefully; avoids white-screen crashes; displays localized error card with a prominent "Retry" button. | `tmp/catalog/products/offers/resiliency/res-03-offers-synthetic-500-fault.png` |
| **7.6** | Error Recovery on Retry | Clear synthetic 500 fault and click "Retry". | Table and dialogs recover cleanly and reload product data without requiring a full browser page refresh. | `tmp/catalog/products/resiliency/r04-recovered-after-retry.png` |
| **7.7** | Offline Network Disconnection | Emulate Chrome DevTools offline throttling (`Network.emulateNetworkConditions({ offline: true })`). | UI catches network disconnection as `errors.offline`; displays localized connection guidance notification rather than generic 500 server error copy. | `tmp/catalog/products/offers/resiliency/res-04-offers-offline-network-error.png` |
| **7.8** | Connectivity Restoration | Restore network connectivity to online. | Clicking retry immediately restores healthy communication with the API. | `tmp/catalog/products/media/resiliency/res-05-restored-healthy.png` |
| **7.9** | Review Mode Field & Sub-Dialog Mutation Rejection | Intercept or inject direct mutation payload (`PATCH /products/:id`, `POST /variants`, `POST /offers`, `POST /media`, `PUT /stock`) on a `pending` review product. | Backend rejects with `PRODUCT_IN_REVIEW` (409/422); UI intercepts error envelope and displays localized notification without desyncing form or dialog state. | `tmp/catalog/products/06-products-review-modal-vendor-3p.png` |
| **7.10** | Archived Parent Product Mutation Rejection | Attempt direct sub-resource mutation (`POST /variants`, `POST /offers`, `POST /media`, `PUT /stock`) against an archived parent product. | Backend blocks mutations with `PRODUCT_PARENT_ARCHIVED` (409); UI catches conflict envelope and maintains read-only integrity. | `tmp/catalog/products/09-products-archived-tab.png` |
| **7.11** | Vendor Attribution Banner Network / 404 Fallback | Mock `GET /admin/v1/sellers/:id` network error or unmapped 404 seller ID in review modal. | Banner gracefully falls back to displaying raw seller ID without throwing unhandled exceptions or breaking dialog mount. | `tmp/catalog/products/06-products-review-modal-vendor-3p.png` |
| **7.12** | Reactive Async Mount & Sibling Modal Transition Boundary Resolution | Multi-dialog transitions & deferred SelectContent mounting (Options, Variants, Media) | Mount dialogs with asynchronously loaded options/media data; transition back and forth across sibling modals via footer links ("← Manage Variants", "← Configure Options"). | Asynchronously rendered SelectContent components reactively bind to the enclosing ModalContent element via ModalBoundaryContext without stale null references; navigating across sibling dialogs cleanly detaches prior boundary and binds the new active modal container with zero cross-dialog boundary leakage or coordinate clipping. | `tmp/catalog/products/media/09-transition-to-variants.png` & `10-transition-back-to-media.png` |
| **7.13** | Offline URL Parameter Sync Resilience | Client-side filter or search update while offline (`window.history.replaceState`). | Interacting with search, tabs, or popover filters while offline updates the browser address bar cleanly without triggering Next.js background RSC network round-trips; completely prevents browser-level `ERR_INTERNET_DISCONNECTED` hard navigation crashes. | `tmp/catalog/products/13-products-status-filter-reset.png` |
| **7.14** | Review Queue Initial Mount & Delay Skeletons | Inject 1500ms delay (`DEV_RESPONSE_DELAY_MS=1500` or `x-debug-delay: 1500`) on `/admin/v1/catalog/shadow-drafts`. | `ReviewQueueList` and `ShadowDraftDiffModal` mount with smooth pulsing skeletons across tabs, search bar, and table rows; prevents layout shift or jarring flashes. | `tmp/catalog/review-queue/10-latency-skeleton.png` |
| **7.15** | Review Queue Synthetic 500 Fault & Error Boundary Recovery | Inject synthetic 500 status (`DEV_FAULT_STATUS=500` or `x-debug-fault: 500`) on shadow-draft endpoints. | Catches error envelope gracefully; displays localized error card with a prominent "Retry" button; clicking Retry after clearing fault reloads queue cleanly without full page refresh. | `tmp/catalog/review-queue/11-synthetic-fault.png` |

---

## 11. UI Tests Specification (Brands Management)

### Comprehensive Brands UI Test Suite (Sorted & Grouped)

Verified in `apps/admin` against `apps/api` catalog brand services (`BrandService`, `brand_alias`, brand merge saga).

```
Group 1: Brand Directory, Search & Deep-Linking
Group 2: Brand Creation, Editing & Concurrency Invariants
Group 3: Brand Merge & Alias Consolidation Tool
Group 4: Soft-Delete, Undo, Restore & Product Guards
Group 5: Network, Loading & Resiliency Tests
```

---

#### Group 1: Brand Directory, Search & Deep-Linking

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Desktop Brand Directory | `BrandList` (`/catalog/brands`) | Navigate to `/catalog/brands` at 1440×900 viewport. | Displays header, search bar (`/` shortcut), Active/Archived/All tabs, and table with Name, Slug, Aliases count, Restricted status, and 3-dots action menu. | `tmp/catalog/brands/01-brands-desktop-list.png` |
| **1.2** | Multi-Word Debounced Search | Brand search bar | Type query (e.g. "FX Live Brand 50"). | Debounces 250ms, queries API, filters table results to matching brand rows. | `tmp/catalog/brands/02-brands-search-results.png` |
| **1.3** | Deep-Link Targeting | `useHighlightTarget` | Navigate to `/catalog/brands?highlight=<brandId>`. | Issues high-priority fetch, pins target brand to very top of table with spotlight highlight tint (`bg-primary/5`), and avoids duplicate row display. | `tmp/catalog/brands/03-brands-deep-link-target.png` |
| **1.4** | Mobile Responsive Layout | Mobile breakpoint | Emulate mobile viewport (390×844). | Table converts to stacked card layout with badges, aliases, and accessible action menu. | `tmp/catalog/brands/11-brands-mobile-cards.png` |
| **1.5** | Radix Select Status Filter with Base Brand Color Highlight | `BrandList` status filter | Click status filter Radix Select dropdown ("All statuses"). | Floating menu mounts at elevated z-index; selected option highlights in base brand color with white text, and hover state uses a subtle lighter tint without check icons. | `tmp/catalog/brands/ui-brand-status-filter-select.png` |
| **1.6** | Status Filter Reset on Archived Tab Switch | `BrandList` status tabs & dropdown | Filter by a status (e.g. "Pending") on the Live tab, then switch to "Archived" (either via tab click or deep-link targeting), then return to "Live". | Both manual tab switching and deep-link targeting route through `handleTabChange`, which hides the secondary status dropdown, removes `status` from the URL query string, and resets `statusFilter` to `all`; returning to Live shows all live brands without silently remembering or leaking the leftover filter. | `tmp/catalog/brands/01-brands-desktop-list.png` |

---

#### Group 2: Brand Creation, Editing & Concurrency Invariants

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Create Brand Modal | `BrandFormModal` (Create) | Click **"+ New brand"** button. | Opens modal with autofocus on Name, auto-slug preview, English Display Name, Status, Restricted switch, Logo key, and Alias input chip field. | `tmp/catalog/brands/04-brands-create-modal-open.png` |
| **2.2** | Add Brand Aliases | Alias chip manager | Enter alias names (e.g. "Nova Audio") and click Add / press Enter. | Aliases added as removable chips; validates uniqueness before saving. | `tmp/catalog/brands/05-brands-create-aliases-chips.png` |
| **2.3** | Edit Brand Modal | `BrandFormModal` (Edit) | Click "Edit" in row action menu. | Prepopulates existing brand attributes and aliases; saves with `expectedUpdatedAt` concurrency guard. | `tmp/catalog/brands/06-brands-edit-modal-restricted.png` |
| **2.4** | Restricted Brand Toggle | Restricted switch | Toggle "Restricted (counterfeit-prone)" switch in edit modal. | Updates immediately; restricted badge displays; signals catalog moderation requirement (Q31). | `tmp/catalog/brands/06-brands-edit-modal-restricted.png` |
| **2.5** | Pristine Close Guard | Modal dismiss | Open edit modal and close without modifications. | Modal closes instantly without dirty-state confirmation prompt. | `tmp/catalog/brands/04-brands-create-modal-open.png` |

---

#### Group 3: Brand Merge & Alias Consolidation Tool

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Brand Merge Modal Open | `BrandMergeDialog` | Select "Merge" from action dropdown menu on source brand. | Opens merge modal showing source brand name, target brand search picker, and permanent consolidation warning banner. | `tmp/catalog/brands/07-brands-merge-modal-open.png` |
| **3.2** | Select Target Brand & Preview | Target brand selector | Choose destination brand from searchable list. | Destination brand is selected and highlighted in the candidate picker list; enables Merge action button. | `tmp/catalog/brands/08-brands-merge-target-selected.png` |
| **3.3** | Execute Merge Transaction | Merge submit action | Confirm merge action. | API runs single atomic transaction: aliases repointed to target, source brand marked `mergedIntoBrandId` and soft-deleted, products consolidated, success toast fired. | `tmp/catalog/brands/ui-brand-merge-dialog-title.png` |

---

#### Group 4: Soft-Delete, Undo, Restore & Product Guards

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | Soft Delete with Undo Toast | `useSoftDeleteWithUndo` | Click "Delete" on an unused brand. | Row disappears optimistically; single toast notification appears with actionable **"Undo"** and 5s `TimerBar` countdown. | `tmp/catalog/brands/09-brands-soft-delete-undo.png` |
| **4.2** | Brand Archival Guard on Live Products | Delete action guard | Attempt to archive brand currently referenced by live products. | Intercepts `BRAND_HAS_PRODUCTS` (409) conflict; displays localized warning toast: *"Cannot archive this brand because it is used by active or draft products."* | `tmp/catalog/brands/09-brands-soft-delete-undo.png` |
| **4.3** | Archived Tab & Restore Confirmation | Archived view | Switch to "Archived" tab; click "Restore" on archived brand row. | Modal confirms un-archival; brand restores to active list upon confirmation. | `tmp/catalog/brands/10-brands-archived-tab.png` |
| **4.4** | Merged Brand Restore Blocked | Restore guard | Attempt to restore a brand that was previously merged. | Intercepts `BRAND_MERGE_INVALID` (422) error: *"Cannot restore a brand that was merged into another brand."* | `tmp/catalog/brands/10-brands-archived-tab.png` |

---

#### Group 5: Network, Loading & Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **5.1** | Initial Mount Skeletons | Inject 1500ms delay (`DEV_RESPONSE_DELAY_MS=1500`). | Table grid renders pulsing skeleton rows matching columns without layout jump. | `tmp/catalog/brands/res-01-brands-loading-skeletons.png` |
| **5.2** | Double-Click Save Guard | Inject 1500ms network latency. | Save button disables immediately with inline `Spinner`, preventing duplicate requests. | `tmp/catalog/brands/res-02-brands-submit-spinner-disabled.png` |
| **5.3** | Synthetic Server 500 Fault | Inject 500 status on `/admin/v1/brands`. | UI catches error envelope, displays localized error banner, and exposes working "Retry" button. | `tmp/catalog/brands/res-03-brands-synthetic-500-fault.png` |
| **5.4** | Offline Disconnection Guidance | DevTools offline mode. | Triggers `errors.offline` connection guidance instead of generic 500 server error copy. | `tmp/catalog/brands/res-04-brands-offline-guidance.png` |

---

## 12. UI Tests Specification (Option Types & Global Values)

### Comprehensive Option Types UI Test Suite (Sorted & Grouped)

Verified in `apps/admin` against global option type & value endpoints (`apps/api/src/catalog/option-type.service.ts`).

```
Group 1: Option Types Directory & Deep-Linking
Group 2: Option Type Creation, Data Types & Swatches
Group 3: Option Values Management & Value Deprecation
Group 4: Soft-Delete, Undo & In-Use Guards
Group 5: Network, Loading & Resiliency Tests
```

---

#### Group 1: Option Types Directory & Deep-Linking

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Option Types Directory Overview | `OptionTypeList` (`/catalog/option-types`) | Navigate to `/catalog/option-types` on desktop. | Displays table with Code, Name, Data Type badge (`select`, `swatch`, `text`, `number`, `bool`), Swatch flag, Values count pill, and actions menu. | `tmp/catalog/option-types/01-option-types-desktop-list.png` |
| **1.2** | Deep-Link Targeting | `useHighlightTarget` | Navigate to `?highlight=<optionTypeId>`. | Pinned to top of table with spotlight highlight tint; avoids duplication when full page finishes loading. | `tmp/catalog/option-types/02-option-types-deep-link-target.png` |
| **1.3** | Mobile Responsive Card Layout | Mobile breakpoint | Emulate mobile screen (390×844). | Transforms to responsive card layout with values count and accessible actions. | `tmp/catalog/option-types/09-option-types-mobile-cards.png` |
| **1.4** | Radix Select Status Filter with Base Color Styling | `OptionTypeList` status filter | Open status filter dropdown on option types page. | Renders styled Radix Select with base brand background and white text on selected status and lighter tint on hover. | `tmp/catalog/option-types/ui-option-types-status-filter.png` |

---

#### Group 2: Option Type Creation, Data Types & Swatches

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Create Option Type Modal | `OptionTypeFormModal` (Create) | Click **"+ New option type"** button. | Opens modal with Code, Name, Data Type selector (`select`, `swatch`, `text`, `number`, `bool`), and Has Swatch toggle. | `tmp/catalog/option-types/03-option-types-create-modal-open.png` |
| **2.2** | Swatch Configuration | Swatch data type | Select `swatch` data type and enable "Has swatch" switch. | Displays color swatch preview helper explaining that values will support color swatches with hex codes. | `tmp/catalog/option-types/04-option-types-swatch-config.png` |
| **2.3** | Edit Option Type Modal | `OptionTypeFormModal` (Edit) | Click "Edit" in row menu. | Prepopulates fields; Data Type is rendered immutable (locked) to protect existing variants; checks `expectedUpdatedAt`. | `tmp/catalog/option-types/05-option-types-edit-modal-locked.png` |
| **2.4** | Elevated Radix Select Data Type Picker | `OptionTypeFormModal` (Data type select) | Open "+ New option type" modal and trigger Data Type select. | SelectContent renders at elevated `z-[60]` over dialog backdrop (`z-50`) without z-index clipping; selected item highlights in base background with white text. | `tmp/catalog/option-types/ui-option-type-form-datatype-select.png` |

---

#### Group 3: Option Values Management & Value Deprecation

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Option Values Section in Form | Values management | In Edit modal, scroll down to Values section. | Shows existing values list with Name, Code, Status badge, Swatch color preview, and action controls. | `tmp/catalog/option-types/06-option-types-manage-values-open.png` |
| **3.2** | Add Option Value with Swatch | Add value form | Enter value code (e.g. `crimson-red`), label (`Crimson Red`), and swatch hex. | Value input fields ready with colored swatch preview chip; adds value to catalog. | `tmp/catalog/option-types/07-option-types-add-value-swatch.png` |
| **3.3** | Deprecate Option Value | Value status toggle | Toggle status of a value to `deprecated`. | Value is marked deprecated; hidden from new variant creation forms while preserving historical variants and orders. | `tmp/catalog/option-types/06-option-types-manage-values-open.png` |

---

#### Group 4: Soft-Delete, Undo & In-Use Guards

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | Soft Delete with Undo Toast | `useSoftDeleteWithUndo` | Click "Delete" on an unused option type. | Optimistically hidden; toast displays with **"Undo"** and 5s countdown `TimerBar`. | `tmp/catalog/option-types/08-option-types-soft-delete-undo.png` |
| **4.2** | In-Use Deletion Guard | Delete action guard | Attempt to delete option type assigned to active category options or products. | Backend returns `409 CONFLICT`; UI displays localized alert preventing deletion. | `tmp/catalog/option-types/ui-option-types-table-truncation.png` |

---

#### Group 5: Network, Loading & Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **5.1** | Initial Loading Skeletons | Inject 1500ms latency. | Table displays skeleton placeholders without layout shifts. | `tmp/catalog/option-types/res-01-option-types-loading-skeletons.png` |
| **5.2** | Double-Submit Guard | Inject 1500ms delay on POST. | Button displays active spinner and disables clicks during mutation. | `tmp/catalog/option-types/res-02-option-types-submit-spinner-disabled.png` |
| **5.3** | Synthetic 500 Fault Handling | Inject 500 on option types fetch. | Error boundary displays localized message and retry action. | `tmp/catalog/option-types/res-03-option-types-synthetic-500-fault.png` |
| **5.4** | Offline Disconnection | Offline DevTools throttling. | Shows localized connection guidance copy. | `tmp/catalog/option-types/res-04-option-types-offline-guidance.png` |

---

## 13. UI Tests Specification (Value Sets Management)

### Comprehensive Value Sets UI Test Suite (Sorted & Grouped)

Verified in `apps/admin` against `apps/api/src/catalog/value-set.service.ts` with connection-queue sequencing optimizations.

```
Group 1: Value Sets Directory, Search & Deep-Link Spotlight
Group 2: Value Set Creation, Staging & Reordering
Group 3: Soft-Delete, Undo & Lifecycle Restore
Group 4: Network, Connection Cap & Resiliency Tests
```

---

#### Group 1: Value Sets Directory, Search & Deep-Link Spotlight

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Value Sets Directory Overview | `ValueSetList` (`/catalog/value-sets`) | Navigate to `/catalog/value-sets` on desktop. | Displays header, search bar, Option Type dropdown filter, Live/Archived/All tabs, and table with Name, Scoped Option Type, Staged Values list, and actions menu. | `tmp/catalog/value-sets/01-value-sets-desktop-list.png` |
| **1.2** | Multi-Word Tokenized Search | Value set search | Type multi-token search (e.g. "Apparel Sizes"). | 250ms debounced search filters table by token match count without UI stutter. | `tmp/catalog/value-sets/10-multi-word-search-results.png` |
| **1.3** | Filter Dropdown Capped Height | Option type filter dropdown | Click option type dropdown filter. | Dropdown list is scrollable and capped (`max-h-60`) to prevent viewport overflow. | `tmp/catalog/value-sets/11-filter-dropdown-capped.png` |
| **1.4** | Deep-Link Spotlight Immediate Paint | `useHighlightTarget` | Navigate to `?highlight=<valueSetId>`. | Target item is spotlighted at top of list with amber tint on first paint with zero connection queue lag (`requestStart - startTime ≈ 1ms`). | `tmp/catalog/value-sets/09-deep-link-spotlight-immediate.png` |
| **1.5** | Mobile Responsive Card View | Mobile breakpoint | Emulate mobile viewport (390×844). | Table converts to responsive card view with pill chips and accessible action menu. | `tmp/catalog/value-sets/08-value-sets-mobile-cards.png` |
| **1.6** | Standardized Radix Select Option Type Filter | `ValueSetList` filter | Open Option Type filter on value sets list. | Dropdown displays capped scrollable list of option types with Radix Select semantics, base background with white text on selected option, and no dummy disabled items. | `tmp/catalog/value-sets/ui-value-sets-filter-select.png` |

---

#### Group 2: Value Set Creation, Staging & Reordering

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Create Value Set Modal | `ValueSetFormModal` (Create) | Click **"+ Add Value Set"** button. | Opens modal with Name, Option Type selector, and empty staged items container with warning banner: *"Please select an option type to add values."* | `tmp/catalog/value-sets/02-value-sets-create-modal.png` |
| **2.2** | Stage Values from Option Type | Option type select | Select an option type (e.g. "Size"). | Available option values appear as selectable checkboxes; warning banner dismisses. | `tmp/catalog/value-sets/03-value-sets-create-staging-values.png` |
| **2.3** | Clear Staging on Option Type Switch | Switch option type in create mode | Change selected option type from Size to Color. | Previously staged values are automatically cleared; loads new option type's available values. | `tmp/catalog/value-sets/03-value-sets-create-staging-values.png` |
| **2.4** | Save Value Set & Pinning | Save creation modal | Fill name ("Men's Shirt Sizes"), select XS–XXL, click Save. | Modal closes, success toast fires, new value set appears pinned at top of list with amber highlight. | `tmp/catalog/value-sets/04-value-sets-created-row.png` |
| **2.5** | Edit Value Set & Immutable Type | `ValueSetFormModal` (Edit) | Click "Edit" in row menu. | Opens modal; Option Type is rendered as an immutable locked badge; name and staged items remain editable. | `tmp/catalog/value-sets/05-value-sets-edit-modal-reorder.png` |
| **2.6** | Atomic Staged Items Reordering | Move Up / Move Down buttons | Click Move Up/Down on a staged value item. | Values swap positions atomically; display order persists on save. | `tmp/catalog/value-sets/05-value-sets-edit-modal-reorder.png` |
| **2.7** | Capped Modal Values Container | Modal scroll container | Open value set with >20 values. | Staged values container scrolls cleanly with capped max height (`max-h-60`). | `tmp/catalog/value-sets/12-modal-values-capped.png` |
| **2.8** | Elevated Radix Select & Values Picker State | `ValueSetFormModal` | Open value set form and click Option Type select or pick available values. | Option Type Radix Select mounts cleanly over modal at `z-[60]`; values picker displays informative placeholder when all values are staged. | `tmp/catalog/value-sets/ui-value-set-form-optiontype-select.png` & `ui-value-set-form-values-picker.png` |

---

#### Group 3: Soft-Delete, Undo & Lifecycle Restore

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Soft Delete with Undo Toast | `useSoftDeleteWithUndo` | Click "Archive" in row menu. | Row optimistically disappears; single toast appears with **"Undo"** and 5s countdown `TimerBar`. | `tmp/catalog/value-sets/06-value-sets-soft-delete-undo.png` |
| **3.2** | Archived Tab View | Archived status tab | Switch to "Archived" tab. | Lists archived value sets with read-only View modal and Restore action. | `tmp/catalog/value-sets/07-value-sets-archived-tab.png` & `13-archived-tab-view.png` |
| **3.3** | Restore Archived Value Set | Restore action | Click "Restore" on an archived value set. | Confirmation dialog opens; confirming restores value set to Live list with success notification. | `tmp/catalog/value-sets/07-value-sets-archived-tab.png` |

---

#### Group 4: Network, Connection Cap & Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **4.1** | Connection Cap Optimization | Mount list in React StrictMode. | Sequential fetch architecture keeps initial burst to ≤ 3 concurrent requests, avoiding Chrome's 6-connection pool stall. | `tmp/catalog/value-sets/09-deep-link-spotlight-immediate.png` |
| **4.2** | Initial Loading Skeletons | Inject 1500ms delay. | `ScrollLoadSkeleton` pulses smoothly without layout shifts. | `tmp/catalog/value-sets/01-value-sets-desktop-list.png` |
| **4.3** | Double-Click Save Guard | Inject 1500ms delay on submit. | Save button disables immediately with inline `Spinner`. | `tmp/catalog/value-sets/04-value-sets-created-row.png` |
| **4.4** | Synthetic Server 500 Fault | Inject 500 on `/admin/v1/value-sets`. | Catches error envelope; shows localized error card with working "Retry". | `tmp/catalog/value-sets/01-value-sets-desktop-list.png` |
| **4.5** | Offline Disconnection Guidance | DevTools offline mode. | Displays localized `errors.offline` guidance notification. | `tmp/catalog/value-sets/01-value-sets-desktop-list.png` |

---

## 14. UI Tests Specification (Category Options Mapping)

### Comprehensive Category Options UI Test Suite (Sorted & Grouped)

Verified in `apps/admin` against category-option configuration endpoints (`apps/api/src/catalog/category.service.ts` at `PUT /admin/v1/categories/:id/options/:optionTypeId`).

```
Group 1: Category Options Dialog & Responsive Layout
Group 2: Option Axis Mapping Configuration & Value Sources
Group 3: Concurrency Conflict Guards & Soft-Delete Undo
Group 4: Network, Loading & Resiliency Tests
```

---

#### Group 1: Category Options Dialog & Responsive Layout

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Open Category Options Dialog | `CategoryOptionsDialog` | Open row menu on Category row; click "Manage Options". | Opens dialog showing category breadcrumb title, mapped options table, and "+ Add Option" header action. | `tmp/catalog/categories/category-options-dialog-open.png` |
| **1.2** | Desktop Table vs Mobile Cards | Responsive breakpoint | View at 1440px desktop vs 375px mobile. | Desktop renders full data table; mobile smoothly transitions to stacked card layout with badges and action buttons. | `tmp/catalog/categories/01-category-options-desktop.png` & `02-category-options-card-view-mobile.png` |
| **1.3** | Ellipsis Title Truncation | Dialog header | Inspect dialog title for deep nested category path. | Breadcrumb path truncates with ellipsis tooltip, preventing dialog header blowout. | `tmp/catalog/categories/ui-options-ellipsis-title.png` |

---

#### Group 2: Option Axis Mapping Configuration & Value Sources

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Add Category Option Modal | Mapping form modal | Click **"+ Add Option"** in dialog header. | Opens modal with Option Type select (filtered to unmapped options), Applicability (`required` vs `optional`), Variant Axis switch, Price Impact switch, and Value Source. | `tmp/catalog/categories/category-options-form-open.png` |
| **2.2** | Map Predefined Value Set | Value source select | Select `predefined` value source. | Value Set dropdown activates; pick assigned Value Set (e.g. "Apparel Sizes"); saves mapping. | `tmp/catalog/categories/category-options-mapped-table.png` |
| **2.3** | Variant Axis & Price Impact Flags | Variant axis switches | Toggle "Variant Axis" (forms buyable SKU) and "Price Impact" (prompts per-variant pricing). | Badges reflect on mapped options table row ("Variant Axis", "Price Impact"). | `tmp/catalog/categories/ui-category-options-mapped-table.png` |
| **2.4** | Edit Existing Option Mapping | Edit mapping modal | Click "Edit" on a mapped category option row. | Prepopulates form; Option Type is locked; checks `expectedUpdatedAt` concurrency token on save. | `tmp/catalog/categories/03-category-options-edit-form.png` |
| **2.5** | Standardized Radix Selects Without Fake Disabled Items | `CategoryOptionsDialog` mapping form | Trigger Option Type, Applicability, or Value Source selects. | All dropdowns use standardized Radix UI Select components at `h-9` without unselectable `__none__` dummy items; triggers display genuine placeholders. | `tmp/catalog/categories/ui-category-options-clean-select.png` |

---

#### Group 3: Concurrency Conflict Guards & Soft-Delete Undo

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Optimistic Concurrency Conflict | Stale write injection | Attempt to save edits when another admin modified mapping in parallel. | Backend returns `409 CONFLICT`; UI catches conflict, displays notification: *"Mapping has changed since you loaded it; please review latest version."* | `tmp/catalog/categories/04-category-options-conflict-toast.png` |
| **3.2** | Soft Delete with Undo Toast | `useSoftDeleteWithUndo` | Click "Remove" on a mapped category option row. | Option is optimistically removed from table; single toast notification appears with **"Undo"** and 5s countdown `TimerBar`. | `tmp/catalog/categories/category-options-undo-toast.png` |
| **3.3** | Restore Mapping via Undo | Undo toast action | Click "Undo" on the notification toast. | Option immediately restores to the active table with previous configuration preserved. | `tmp/catalog/categories/category-options-restored-table.png` |

---

#### Group 4: Network, Loading & Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **4.1** | Initial Dialog Loading Skeletons | Inject 1500ms delay. | Displays skeleton placeholders matching options table structure. | `tmp/catalog/categories/ui-category-options-dialog-active.png` |
| **4.2** | Double-Click Save Guard | Inject 1500ms delay on PUT. | Save button disables immediately with inline spinner. | `tmp/catalog/categories/05-category-options-save-success.png` |
| **4.3** | Synthetic Server 500 Fault | Inject 500 on options route. | Displays localized error card inside dialog with working "Retry". | `tmp/catalog/categories/category-options-dialog-open.png` |
| **4.4** | Offline Disconnection Guidance | DevTools offline mode. | Displays localized connection guidance copy. | `tmp/catalog/categories/category-options-dialog-open.png` |

---

## 15. UI Tests Specification (Category Hierarchy & Tree Management)

### Comprehensive Categories UI Test Suite (Sorted & Grouped)

Verified in `apps/admin` against PostgreSQL `ltree` category services (`apps/api/src/catalog/category.service.ts`).

```
Group 1: Category Tree Navigation & Hierarchy
Group 2: Drag-and-Drop Reordering & Reparenting
Group 3: Category Creation, Editing & Invariants
Group 4: Soft-Delete with Undo & Product Dependency Guards
Group 5: Archived Tab, Restore Lifecycle & Search
Group 6: Network, Loading & Resiliency Tests
```

---

#### Group 1: Category Tree Navigation & Hierarchy

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Hierarchical Tree Overview | `CategoryTree` (`/catalog/categories`) | Navigate to `/catalog/categories` on desktop. | Displays category tree with nested indentation, chevron collapse/expand toggles, Active/Archived/All tabs, and search bar. | `tmp/catalog/categories/01-category-tree-desktop.png` |
| **1.2** | Node Collapse & Expand | Tree node toggles | Click chevron arrow on a parent node with sub-categories. | Smoothly collapses and expands child category branch without layout jump. | `tmp/catalog/categories/01-category-tree-desktop.png` |
| **1.3** | Deep-Link Target Promotion | `useHighlightTarget` | Navigate to `?target=<categoryId>`. | Targeted category node auto-expands in tree and is highlighted with amber tint. | `tmp/catalog/categories/01-category-tree-desktop.png` |
| **1.4** | Mobile Responsive Viewport | Mobile breakpoint | Emulate mobile screen (390×844). | Tree adapts with responsive touch targets, simplified indentation, and mobile action drawer. | `tmp/catalog/categories/02-category-tree-mobile.png` |

---

#### Group 2: Drag-and-Drop Reordering & Reparenting

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Reorder Sibling Categories | Drag handle | Drag category row and drop above/below sibling. | Drop indicator line renders; row moves optimistically; position flash highlights moved row; updates `position` in DB. | `tmp/catalog/categories/01-category-tree-desktop.png` |
| **2.2** | Reparent Category Branch | Tree drop target | Drag category onto a new parent category node. | Backend executes atomic `ltree` transaction updating `path` for the category and all descendants. | `tmp/catalog/categories/01-category-tree-desktop.png` |
| **2.3** | Cyclical Reparenting Guard | Drop validator | Attempt to drag parent category into one of its own descendants. | Drag operation is disallowed / drops inertly, preventing cyclic hierarchy corruption. | `tmp/catalog/categories/01-category-tree-desktop.png` |

---

#### Group 3: Category Creation, Editing & Invariants

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Create Root Category Modal | `CategoryFormModal` (Root) | Click **"+ New category"** button. | Opens modal with Name, auto-slug generator preview, Parent Category (default "None (Root)"), and Description. | `tmp/catalog/categories/03-category-add-modal.png` |
| **3.2** | Create Sub-Category | Parent picker | Select parent from category tree dropdown. | Displays breadcrumb path preview of future category path; saves nested under parent. | `tmp/catalog/categories/03-category-add-modal.png` |
| **3.3** | Edit Category Modal | `CategoryFormModal` (Edit) | Select "Edit" from row 3-dots action menu. | Prepopulates category attributes; saves with `expectedUpdatedAt` concurrency token. | `tmp/catalog/categories/04-category-edit-modal.png` |
| **3.4** | Row Actions Menu | Row action dropdown | Click 3-dots menu on category row. | Displays actions: "Edit", "Options", "Add child", "Archive". | `tmp/catalog/categories/05-category-row-menu.png` |
| **3.5** | Pristine Close Guard | Modal dismiss | Open edit modal and close without modifying fields. | Closes cleanly without prompting dirty-state confirmation. | `tmp/catalog/categories/ui-pristine-edit-closed.png` |

---

#### Group 4: Soft-Delete with Undo & Product Dependency Guards

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | Soft Delete with Undo Toast | `useSoftDeleteWithUndo` | Click "Archive" on an unused leaf category. | Row optimistically disappears from tree; single toast appears with **"Undo"** and 5s countdown `TimerBar`. | `tmp/catalog/categories/category-options-undo-toast.png` |
| **4.2** | Category Archival Guard on Products (Q32) | Archival guard | Attempt to archive category that has live products assigned. | Intercepts `CATEGORY_HAS_PRODUCTS` (409) conflict; displays localized warning: *"Cannot archive category while N product(s) reference it; re-categorize or archive products first."* | `tmp/catalog/categories/04-category-options-conflict-toast.png` |
| **4.3** | Child Categories Archival Guard | Tree delete guard | Attempt to archive a category that has active child categories. | Backend blocks deletion; UI displays error instructing admin to move or archive sub-categories first. | `tmp/catalog/categories/04-category-options-conflict-toast.png` |

---

#### Group 5: Archived Tab, Restore Lifecycle & Search

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **5.1** | Archived Tab Directory | Archived status tab | Switch to "Archived" tab. | Displays archived categories with hierarchical breadcrumb trails and Restore row actions. | `tmp/catalog/categories/07-category-archived-tab.png` |
| **5.2** | Restore Leaf Category | Restore modal | Click "Restore" on an archived category whose parent is active. | Confirmation modal opens; confirming restores category back to active tree. | `tmp/catalog/categories/07-category-archived-tab.png` |
| **5.3** | Restore Blocked on Archived Parent | Restore guard | Attempt to restore category whose parent is currently archived. | Intercepts `CATEGORY_PARENT_ARCHIVED` (409); displays message: *"Cannot restore category because its parent category is archived; restore parent first."* | `tmp/catalog/categories/07-category-archived-tab.png` |
| **5.4** | Category Search & URL Filter Sync | Search & URL sync | Type search query (e.g. "Apparel"); reload page. | Filtered results display; query persists in URL query parameters (`?q=Apparel`). | `tmp/catalog/categories/08-category-search-filter.png` |

---

#### Group 6: Network, Loading & Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **6.1** | Initial Tree Loading Skeletons | Inject 1500ms delay. | Renders tree skeleton lines with hierarchical indents during fetch. | `tmp/catalog/categories/ui-category-options-dialog-active.png` |
| **6.2** | Double-Click Mutation Guard | Inject 1500ms delay on PUT/POST. | Submit button enters disabled state with inline `Spinner`. | `tmp/catalog/categories/05-category-options-save-success.png` |
| **6.3** | Synthetic Server 500 Fault | Inject 500 status on category route. | Catches error envelope; displays localized error card with working "Retry". | `tmp/catalog/categories/04-category-edit-modal.png` |
| **6.4** | Offline Disconnection Guidance | DevTools offline mode. | Triggers `errors.offline` connection guidance banner. | `tmp/catalog/categories/04-category-edit-modal.png` |
| **6.5** | Tree-View Load Error & Retry | Inject synthetic failure on initial category tree load (`listCategories`). | Renders localized error line (`list.loadError`: *"Couldn’t load the list."*) with working "Try again" button; clicking "Try again" clears error state and re-fetches. | `tmp/catalog/categories/04-category-edit-modal.png` |

---

## Changelog

- 2026-12-29 — Upload keys never hold the file name (RV-47, `16`).
- 2026-12-08 — Restock ETA fix passed on review: admin stock modal saved on-hand with a passed ETA (2026-12-03) kept; a new past date (2026-12-01) shows the inline error and the API returns 422 `RESTOCK_ETA_PAST`.
- 2026-12-08 — Restock ETA past-date floor applies only to a new or changed date: a saved ETA that has since passed no longer blocks stock saves (admin and seller). `restockEtaSchema` keeps format + year range; `StockService` refuses a new past date (`RESTOCK_ETA_PAST`). Scenario 5.30 wording updated.
- 2026-11-25 — UI test 5.32 (handling days 0–5, admin offer form) written (not run).
- 2026-11-19 — Storefront Phase 13 Review Findings Polish (N1–N7): resolved second review findings. Constrained brand link in `ProductTile` with `self-start w-fit max-w-full` and dropped vertical height padding (N1/N6); repointed `fx-merged-brand` seed fixture to `fx-no-aliases` with live products for canonical 308 redirect testing (N2); re-captured distinct verified screenshots for pdp-brand-link, brand-redirect-308, and resiliency-error-500 (N3); quoted filter value in `getBrandProductCount` (N4); wrapped brand `generateMetadata` in `try/catch` to ensure route error boundary renders styled `PublicError` on 500 (N5); added dedicated `catalog.brands.noProductsTitle` translation for brand empty states (N7).
- 2026-11-19 — Storefront Phase 13 Verification Polish: resolved verification findings B1–B15. ProductCard overlay raised to `z-[1]` restoring image click navigation to PDP across all listings, brand link constrained with `max-w-full truncate`, >= 44px tap targets enforced on directory jump letters and product card brand links, dedicated 0-product brand copy (`catalog.brands.noProducts`) added, Meilisearch `maxValuesPerFacet` raised to 10000, 503 propagated on search engine unavailability, single-brand count filter added to `getBrandBySlug`, persistent `fx-merged-brand` fixture added, and ISR 300s caching applied to directory and brand detail pages (`revalidate = 300`).
- 2026-11-19 — Storefront Phase 13 (Brand Directory & Brand Pages): implemented public storefront endpoints `GET /catalog/v1/brands` and `GET /catalog/v1/brands/:slug` in `StorefrontController` resolving canonical live brand with Meilisearch product counts and 308 permanent redirect following `mergedIntoBrandId` chains; added storefront Brand Directory (`/[locale]/brands`) with A–Z jump bar and Brand Page (`/[locale]/brands/[slug]`) with `ListingResults` scoped to `{ kind: 'brand' }`.

- 2026-11-17 — Storefront PDP (redesign phase 3): section 4 records how the buyer picker resolves combinations and the new `options` / `selectedVariantId` read-model fields; section 9 item 14 marked partly built (variant gallery, magnifier, viewer, native video; HLS/DASH and offer media still open). Product endpoint now filters media to `active`. Demo seed gains colour-tagged media (`packages/db/prisma/seed/demo/media.ts`).

- 2026-11-12 — Review Queue Counter Badge, Table Densification, Entity Resolution & Stale Reason Cleanup:
  - **Always-Pending Review Queue Counter Badge**: Bound the review queue tab badge under the page title (`Pending - <pendingCount>`) strictly to fixed "Pending" text and `totalPending` across all tabs (Pending, Approved, Rejected, Cancelled, All), preserving dynamic page title tracking while keeping the badge text and counter focused on actionable pending items; capped at `9+` past 9.
  - **Desktop Table Column Densification**: Removed the multi-chip `changedFields` column from the desktop review table to eliminate horizontal column bloating when 4+ fields change; detailed diffs are inspected in `ShadowDraftDiffModal`.
  - **Foreign-Key Entity Display Name Resolution (Rule G12)**: In `ShadowDraftService.getDiff()`, resolved `brandId` foreign-key UUIDs to their display names ("Megaphone Industries" → "Levi's") on both live and proposed sides via Prisma lookups, falling back to raw UUIDs if an entity cannot be found.
  - **`categoryId` Resolution & Tier-3 Classification (Dormant-by-Design)**: Added corresponding `categoryId` resolution logic in `getDiff()` mirroring `brandId`. Documented as dormant-by-design infrastructure (same invariant as `spec` deep-merge): under `updateProductRequestSchema` (`packages/contracts/src/catalog.ts:571-583`), `categoryId` is permanently locked after creation, so category changes are rejected at the Zod perimeter (B4) and cannot currently reach the review queue.
  - **Stale Rejection Reason Cleanup**: Explicitly cleared `rejectionReason: null` in `reviewDraft` on full approval (`action: 'approve'`) and conditioned readonly metadata display in `ShadowDraftDiffModal` on `draft.status === 'rejected' && draft.rejectionReason`, preventing approved drafts from displaying misleading stale rejection reasons.

- 2026-11-11 — Product Review Queue Governance, OCC Freshness, and Responsive Refinement:
  - **OCC Live Entity Drift Protection (`assertFreshness` & `_baseline`)**: Captured live baseline values at draft creation, update, and reopen time in `snapshot._baseline`. At review time (`reviewDraft` full or partial), `assertFreshness` compares live entity attributes against the captured baseline, rejecting stale writes with 409 `LIVE_ENTITY_DRIFTED` and localized user guidance to prevent silent clobbering of concurrent live updates.
  - **Multi-Field `spec` JSONB Deep-Merge (Dormant-by-Design)**: In `upsertShadowDraft()`'s `existingPending` branch, updated specification updates to deep-merge sub-keys (`{ ...existing.spec, ...incoming.spec }`) instead of replacing the entire object, preserving untouched specifications across successive edits; verified via unit tests in `shadow-draft.service.test.ts`. Documented as dormant-by-design infrastructure (same invariant as Stock Tier-1), since `spec` is currently classified as Tier 2 and the admin UI does not currently expose a product spec editor.
  - **Tokenized SQL-Native Search & Ranking**: Replaced hand-rolled ILIKE queries in `ShadowDraftService.list` with `buildTokenSearch` joining `catalog.product`, applying SQL ranking across `title_i18n->>'en' || ' ' || slug`.
  - **Shared Scroll-Load Pagination Convention**: Migrated manual button pagination in `ReviewQueueList` to the monorepo `useScrollLoad` sentinel pattern (`ScrollLoadFooter`, `ScrollLoadSkeleton`, `ScrollLoadError`).
  - **Responsive Mobile Card Layouts & Action Stacking**: Added `<lg:hidden>` mobile card layouts to both `ReviewQueueList` and `ShadowDraftDiffModal`, and responsive modal footer stacking (`flex-col sm:flex-row`), ensuring clean display on mobile viewports (< 1024px).
  - **Visual Polish & Humanization**: Applied distinctive calm amber styling to the "Pending" decision toggle, merged "Proposed By" and "Proposed At" into a single combined column, and humanized changed field badges (`humanizeFieldKey`).
  - **Dedicated Cancelled Status Tab**: Added `cancelled` tab filter to `ReviewQueueList` allowing inspection of cancelled shadow drafts.
  - **Context-Aware Review Diversion Toasts**: Updated Product (`product-list.tsx`) and Offer (`offer-form-modal.tsx`) edit submit handlers to inspect `shadowDraft` in API responses, displaying `"Submitted for review"` toast copy instead of `"Updated successfully"`.

- 2026-11-06 — Media Pipeline Hardening, Reversibility Invariant & Shared Contract Consolidation:
  - **Soft-Delete Media Preservation Invariant (Plan/32 & ADR-0003)**: Removed synchronous media deletion from soft-delete `ProductService.remove()`. Preserves `MediaAsset` rows and storage objects when a product is archived, maintaining the soft-delete-with-undo pattern across the catalog; restoring a product via `ProductService.restore()` restores all media intact without data loss; added integration test coverage verifying media preservation and restoration.
  - **Unselected Video Poster Candidate Pruning (D6 Storage Leak Fix)**: Pruned unselected candidate frames in `MediaService.create` and `MediaService.update` when a `posterKey` is chosen, immediately deleting unselected candidate files from storage via `StorageService.deleteFile` and trimming `posterCandidates` in the DB to only referenced keys; updated worker validation to skip candidate frame generation when a poster is already selected; added integration test verifying candidate file deletion on create and update.
  - **ResponsiveImage sizes Markup Correctness (D4)**: Conditioned the `sizes` attribute on the underlying `<img>` tag in `ResponsiveImage` to render only when `jpegSrcSet` is present, eliminating orphaned `sizes` attributes with empty `srcset` on non-variant fallback images.
  - **Consolidated `isInternalStorageKey` in `@shopnetic/contracts`**: Consolidated duplicated and loose internal key validation across `apps/api` and `apps/workers` into a single canonical `isInternalStorageKey` utility and `INTERNAL_STORAGE_KEY_REGEX` in `@shopnetic/contracts`, strictly aligned with the PostgreSQL partial unique index regex (`^[a-z]+/[0-9a-f]{8}-...`); added unit test coverage in `@shopnetic/contracts`.
  - **Automated Conflict & Concurrency Testing**: Added integration tests in `media.service.integration.test.ts` verifying that duplicate internal storage keys trigger `MEDIA_FILE_KEY_CONFLICT` (409) with global error messaging (`a media asset with this file key already exists`) across both identical and distinct owners, while external URLs remain unconstrained and shareable.
  - **Image Variant Processing Resiliency**: Added 15-second test execution budget for sharp multi-format (AVIF/WebP/JPEG) variant generation tests in `apps/workers` and `apps/api`, eliminating concurrency flakiness under heavy Turborepo pipeline loads.

- 2026-11-09 — Implemented Video & Image Content Moderation Pipeline (Phase 5, Scenario 4.41):
  - **AWS Rekognition Confidence Threshold**: Lowered `MEDIA_REKOGNITION_MIN_CONFIDENCE` in `@shopnetic/contracts`, `apps/api/src/storage/rekognition-moderation.ts`, and `apps/workers/src/media/rekognition-moderation.ts` from 80% to 70% for more aggressive automated content blocking.
  - **Video Moderation Pending Hold & Storefront Filtering**: On video creation (single-file or bulk upload), initial status is set to `status: 'pending'`; added optional `status` filter parameter to `MediaService.listForOwner(ownerType, ownerId, status)` and `GET /admin/v1/products/:id/media?status=active`, ensuring storefront / public PDP queries strictly exclude `pending` and `rejected` media assets.
  - **Admin Moderation Pending Badge & Auto-Polling**: In `ProductMediaDialog`, rendered `"Moderation pending"` warning badge (`badgePending`) on `pending` media cards; wired `startVariantPolling` and `handleMediaSaved` to poll and automatically update card status when the background moderation job completes.
  - **Async Video Moderation Queue & Worker (`video-moderation`)**: Added `QueueName.VIDEO_MODERATION = 'video-moderation'` and `VideoModerationJob` contract in `@shopnetic/events`; created `VideoModerationQueueService` in `apps/api/src/queue/`; implemented `processVideoModerationJob` in `apps/workers/src/media/video-moderation-processor.ts` and registered worker on BullMQ with concurrency 5; uses AWS Rekognition `StartContentModeration` and delayed polling `GetContentModeration` on S3; supports dev mock mode on local storage (auto-approves clean videos, rejects and unlinks files containing `fail_moderation` or `prohibited` in filename); fails open to `status: 'active'` on AWS errors or 2-minute timeouts.
  - **AWS IAM Policy Requirements**: Documented required AWS IAM permissions for production deployment:
    - `rekognition:DetectModerationLabels` (synchronous image moderation)
    - `rekognition:StartContentModeration` (asynchronous video moderation initiation)
    - `rekognition:GetContentModeration` (asynchronous video moderation polling)
    - `s3:GetObject` on the configured `STORAGE_BUCKET` for the IAM role/credentials.

- 2026-11-09 — Implemented Drag-and-Drop Reordering, Multi-Select Bulk Actions & Per-Category Media Rules (Phase 4, Scenarios 4.38–4.40):
  - **HTML5 Drag-and-Drop Reordering (Scenario 4.38)**: Enabled native HTML5 drag-and-drop on media cards in `ProductMediaDialog` with GripVertical handle and card dragging; provides live visual insertion indicators (`before` / `after`) during drag-over; restricted to the `All` tab and active editable products; executes optimistic position updates with instant rollback upon failure; persists new order via `PUT /admin/v1/products/:id/media/reorder`.
  - **Multi-Select Selection & Sticky Bulk Action Bar (Scenario 4.39)**: Added individual selection checkboxes to media cards with visual highlight rings; provided toolbar "Select All" / "Deselect All" button with tri-state indeterminate support; revealed sticky bottom bulk action bar (`data-testid="bulk-actions-bar"`) upon selecting 1+ assets; added bulk "Clear Tags" invoking `deleteMediaTag` across selected assets; added bulk "Delete Selected" prompting via `BulkDeleteConfirmModal` and executing parallel non-blocking `deleteMedia` with partial failure preservation.
  - **Per-Category Media Rules & Pre-Activation Enforcement (Scenario 4.40)**: Added `mediaRules Json?` column to `catalog.category` via migration `20261109120000_category_media_rules` and contracts (`categoryMediaRulesSchema`, `DEFAULT_CATEGORY_MEDIA_RULES`); updated `CategoryFormModal` with min/max images, allow video, and require size chart fields; implemented taxonomy ancestor inheritance in `CategoryService.getResolvedMediaRules`; added live guidance checklist banner (`category-media-rules-banner`) in `ProductMediaDialog` rendering warnings for unmet constraints and green pass badges when compliant; strictly enforced media rules in `ProductService.assertCategoryMediaRules` upon product activation (`status: 'active'`), rejecting non-compliant states with 422 `MEDIA_RULES_VIOLATED`.

- 2026-11-05 — Implemented Video Duration Cap (120s) & 3-Candidate Poster Generation (D7, D6):
  - **120-Second Video Duration Validation (D7)**: Defined `MEDIA_VIDEO_MAX_DURATION_SECONDS = 120` in `@shopnetic/contracts`, constrained `durationS` in `createMediaRequestSchema` and `updateMediaRequestSchema`, and added `MEDIA_VIDEO_DURATION_EXCEEDED` error code; enforced client-side validation in `ProductMediaDialog` via `readVideoDuration` before uploading; enforced server-side validation via native `ffprobe` (`probeVideoDuration`) in `apps/api` (`uploadLocal`) and `apps/workers` (`media-validation-processor`), rejecting videos >120s and unlinking storage files.
  - **3-Candidate Video Poster Auto-Generation (D6)**: Added `posterCandidates` array column to `catalog.media_asset` via migration `20261105130000_media_asset_poster_candidates`; implemented native `ffmpeg` frame extraction (`generatePosterCandidates`) at 25%, 50%, and 75% video duration; added `StorageService.generateAndSavePosterCandidates` and `POST /admin/v1/media/poster-candidates` caching generated JPEG frames; wired 3-column candidate selector cards into `MediaFormModal` with selection checkmarks, updating `posterKey` while preserving manual custom poster input; integrated candidate extraction into BullMQ worker validation; and cascaded candidate file deletion on asset removal.

- 2026-11-05 — Implemented Responsive Image Variants Pipeline & Multi-Frontend picture Elements (D4):
  - **Database Migration & Contracts**: Added `variants jsonb` column to `catalog.media_asset` via migration `20261105140000_media_asset_variants`; added `RESPONSIVE_IMAGE_WIDTHS = [320, 480, 800, 1200, 1600, 2000]`, `RESPONSIVE_IMAGE_FORMATS = ['avif', 'webp', 'jpeg']`, schemas `mediaVariantFileSchema`, `mediaVariantsSchema`, and utility functions `buildResponsiveSrcSet`, `getResponsiveImageSources`, `resolveMediaVariantsUrls`, and `extractVariantKeys` to `@shopnetic/contracts`.
  - **Sharp Pre-Generation Pipeline & BullMQ Queue**: Implemented `generateImageVariantsBuffers` and `buildMediaVariantsRecord` via `sharp` generating 18 variants (6 widths x 3 formats: AVIF quality 80, WebP quality 85, JPEG fallback quality 85) with `withoutEnlargement: true`; created `ImageVariantQueueService` on `QueueName.IMAGE_VARIANTS = 'image-variants'` in `apps/api` and `ImageVariantWorker` processor in `apps/workers`; added synchronous local fallback in `StorageService.generateAndSaveImageVariants` and `MediaService` for instant dev-mode local variant creation.
  - **Multi-Frontend Integration**: Created shared `<ResponsiveImage>` in `@shopnetic/ui` rendering HTML5 `<picture>`, `<source type="image/avif">`, `<source type="image/webp">`, and `<img srcSet="...">` with responsive `sizes` attribute; wired into `apps/admin` thumbnail cards and `ImageMagnifier` / `ImageInspectionModal`, `apps/storefront` via `<ProductMedia>`, and `apps/seller` via `<SellerProductMedia>`.
  - **Clean Variant Pruning & Sweeper Safeguards (D1)**: Extended `MediaService.remove`, `MediaService.update`, and `ProductService.remove` to extract all variant storage keys (`extractVariantKeys`) and purge them alongside base files on deletion or asset replacement; hardened `apps/workers` media sweeper (`media-cleanup-processor.ts`) to query active media assets by `ownerId` and mark variant files referenced, preventing false orphan deletions.

- 2026-11-05 — Implemented Product Media Storage Hardening, Magic-Byte Validation, Orphan Cleanup & Responsive UI Polish:
  - **Internal FileKey Partial Unique Index & Remove-Button Validation Timing (D2, Fix #5)**: Added partial unique index `media_asset_internal_file_key_unique` in PostgreSQL via raw migration scoped to internally-generated storage keys (`<ownerType>/<UUID>/...`), allowing external CDN URLs to be reused across products while preventing duplicate keys on generated uploads; wrapped `MediaService.create` and `update` to catch Prisma `P2002` violations and surface `MEDIA_FILE_KEY_CONFLICT` (409) with localized error copy; changed fileKey clear on dropzone remove button to `shouldValidate: false`, deferring validation to save time.
  - **Orphaned Upload File Cleanup & Sweep Job (D1)**: Implemented synchronous deletion of internal storage files in `StorageService.deleteFile` (local `fs.unlink` with `ENOENT` tolerance, S3 `DeleteObjectCommand`); hooked synchronous file deletion into `MediaService.remove` and `update` (purging old storage files upon replacement after DB save); created `MediaCleanupQueueService` in `apps/api` and BullMQ background sweep processor in `apps/workers/src/media/media-cleanup-processor.ts` pruning unreferenced storage objects older than 1 hour.
  - **Magic-Byte File Validation & S3 Async Inspection (D5)**: Built cross-platform `detectMediaFileType` and `isValidMediaFileType` in `@shopnetic/contracts` detecting PNG, JPEG, GIF, WebP, AVIF, MP4, and WebM byte signatures; constrained `requestUploadUrlSchema.contentType` to `ALLOWED_MEDIA_MIME_TYPES` and added `MEDIA_TYPE_INVALID` error code; enforced client-side header inspection in `MediaFormModal` prior to upload; enforced server-side binary validation in `StorageController.uploadLocal` (HTTP 415); implemented async `media-validation` BullMQ worker in `apps/workers` for direct S3 presigned uploads to purge invalid files and mark asset status as `rejected`.
  - **Human-Friendly Media Labels in Subtitles and Fallbacks (D3)**: Implemented `getFriendlyMediaLabel` stripping internal timestamp/hash generation prefixes and URL path segments to show clean file names (e.g. `camera-photo.jpg`) across `ImageInspectionModal` and `VideoPreviewModal` headers and load error views, while preserving full internal paths in `title={asset.fileKey}` tooltips with `cursor-help`.
  - **Dynamic Dropzone Accept & Responsive Modal Polish (Fixes #1, #3, #4)**: Updated dropzone `accept` attribute and hint text dynamically based on selected media kind (`image` vs `video`); refactored `ImageInspectionModal` and `VideoPreviewModal` headers with `flex-col sm:flex-row` and `flex-wrap` action button groups to prevent collision with close buttons on narrow screens (<576px); adjusted inspection modal footer dividers to `sm:border-l`, preventing floating left border artifacts when the Mode Switcher wraps onto its own row.

- 2026-11-02 — Implemented Group 6 Offers & Stock UI/UX Polish, Field Hardening & Resiliency Enhancements (Scenarios 5.20–5.27):
  - **Responsive Layout & Stock Alignment (Scenario 5.20)**: Raised mobile card responsive breakpoint from `sm:` (640px) to `md:` (768px) in `ProductOffersDialog`, eliminating horizontal table scrollbars on tablet portrait screens; right-aligned Stock Level cell text and values (`text-right items-end`) in mobile card view.
  - **Large Offer Set Search & Progressive Pagination (Scenario 5.21)**: Implemented genuine server-side pagination (`limit: 30`, offset cursor via `rankedNextCursor`) and 250ms debounced multi-word seller token search (`q`) across `legalName` and `shop.displayName` in `OfferService.list`; added `/products/:productId/counts` endpoint for live variant tab counts; rendered "Showing X of Y offers" with dynamic "Load more offers" button; eliminated client-side slicing.
  - **Searchable Seller Combobox Hardening (Scenario 5.22)**: Decoupled `SellerCombobox` from fixed 25-row client filter by wiring debounced server-side search (`listSellersPage`); restricted selectable sellers to `status: 'approved'` for new offer and warehouse creation; dropped `@shop-slug` handle across triggers, row options, and table/card views; eliminated Radix popover mouse wheel scroll blocking inside modals via `useModalBoundary`.
  - **Warehouse Country Combobox & Postal Code Validation (Scenario 5.23)**: Replaced free-text 2-letter input with searchable `CountryCombobox` backed by ISO-3166 `COUNTRIES` list in `WarehouseFormModal`; reordered fields (Country → Address Line 1/2 → City & State → Postal/ZIP); implemented per-country postal code format validation (`isValidPostalCode`); hardened character limits across all 6 address fields on both frontend and backend contracts (`WAREHOUSE_LINE1_MAX`, etc.); added comprehensive test suite covering search, country selection, postal code formats, and field lengths.
  - **Shared Modern DatePicker (Scenario 5.24)**: Created reusable, accessible `DatePicker` primitive in `@shopnetic/ui` with right-aligned calendar trigger icon, custom month navigation, day grid, optional time selectors (`showTime`), and direct keyboard typing/pasting; localized dynamic month and weekday names using `Intl.DateTimeFormat(locale)` with customizable label overrides; replaced native `type="date"` and `type="datetime-local"` controls across `OfferFormModal` and `StockAdjustModal`.
  - **Tooltip Field Hints & Neutral Feedback on Stock Adjust (Scenario 5.25)**: Replaced truncated hint `<p>` tags with accessible `<Tooltip>` info icons next to field labels in `StockAdjustModal`, allowing validation errors to wrap without `line-clamp-1` clipping; showed neutral "No changes to save" state on clicking "Update Stock" without edits; localized restock ETA hint text via `products.offers.stockModal.restockEtaHint`.
  - **Field Hardening & Boundary Validation (Scenario 5.26)**: Hardened `STOCK_UNITS_MAX = 999_999` across on-hand and safety stock on both frontend and backend contracts; split minQty and initialStock validation into distinct localized messages for format, minimum, and maximum; enforced list price and sale price ceiling against `OFFER_PRICE_MAX_MINOR = 99_999_900n`.
  - **Buy-Box Candidate Currency Scoping & Range Normalization (Scenario 5.27)**: Scoped qualifying candidate competition in `BuyboxService` to the product catalog reference currency (`product.currency ?? 'USD'`) or dominant currency, preventing unnormalized raw minor-unit comparisons across currencies (e.g. 500 JPY vs $10.00 USD); normalized Buy-Box price range (`minPriceMinor` / `maxPriceMinor`) strictly within that currency.
  - **Test Verification Sweep**: Verified all 221 tests in `apps/admin/src/features/catalog/products/` green (11/11 test files), monorepo-wide `pnpm typecheck` clean across all 16 workspaces, and `pnpm lint` clean across all packages.

- 2026-10-28 — Remediated Soft-Deleted Option In-Use Guard & Soft-Delete Reload Polish:
  - **Soft-Deleted Variant In-Use Guard (Scenario 2.7)**: Fixed `ProductOptionService.remove` so `usedByVariant` only counts active variants (`deletedAt: null`), allowing options to be removed cleanly when all variants on a product have been deleted; purged soft-deleted variants using the removed option in the delete transaction; updated `assertSkuFree` and `create` in `VariantService` to prevent conflicts with soft-deleted variants; added selection validation in `VariantService.restore`.
  - **Optimistic Soft-Delete & Silent Background Resync (Scenario 3.6)**: Added `onOptimisticRemove` and `onOptimisticRestore` hooks to `useSoftDeleteWithUndo` and wired into `ProductVariantsDialog`, `ProductList`, `ProductOffersDialog`, `BrandList`, `OptionTypeList`, and `ValueSetList`; decoupled `resync` in `ProductVariantsDialog` (`resyncVariants`, `background: true`), eliminating full-list skeleton flashes on both delete and undo.

- 2026-10-29 — Remediated Group 4 Product Media Gallery UI/UX, Validation & Read-Only Invariants (Punch-list Items 21–32):
  - **1-Based Position Badges (Scenario 4.3, Item 21)**: Mapped card position badges to human-friendly 1-based numbering (`pos {asset.position + 1}`) across initial add, list load, and drag/button reorder operations while preserving standard 0-indexed database storage.
  - **Video Preview Modal Close Collision & Mobile Footer Stacking (Scenario 4.13, Item 22)**: Added `pr-12` to `ModalHeader` to eliminate collision between top-right `OverlayCloseButton` (`✕`) and header action buttons (`[Open original]`); re-ordered `ModalFooter` flex layout on mobile viewports so playback speed controls render on top and the full-width Close button renders underneath.
  - **Form Validation & Native Bubble Suppression (Scenario 4.10, Item 23)**: Added `noValidate` to `MediaFormModal`'s `<form>` and stripped native browser constraints (`min="1"`) from numeric inputs, eliminating native HTML5 constraint bubbles and enforcing clean design-system inline red error copy evaluated on form submit (`mode: 'onSubmit'`).
  - **Archived & Pending View-Only Guard on Video Preview & Edit Modals (Scenario 4.11, Item 24)**: Passed `readOnly={isReadOnly}` to `VideoPreviewModal` and hid "Edit details" when viewing media of archived or pending products; added `readOnly` defense-in-depth enforcement to `MediaFormModal` disabling fieldsets and hiding mutation actions.
  - **Option Tagging Localized Labels & Dropdown Width (Scenario 4.12, Item 25)**: Updated option tagging dropdown in media cards to resolve human-readable localized labels (`ov?.label.en ?? v.code`) from `optionTypeMap` rather than displaying raw technical slug codes (`redish`); set `min-w-[9rem] max-w-[20rem]` on `SelectContent` to prevent narrow-cell truncation.
  - **Unchanged Edit Save Bypass (Item 26)**: Added `!isDirty` check to `MediaFormModal` on edit mode, cleanly closing the modal without firing redundant backend `PATCH` requests or false success toasts.
  - **Unsaved Changes Discard Confirmation (Item 27)**: Wired `isDirty` with `ConfirmDialog` in `MediaFormModal` prompting the user with standard discard confirmation copy when dismissing with unsaved edits.
  - **Silent Re-Sync on 409 Conflict (Item 28)**: Added conflict tracking in `MediaFormModal` triggering silent background `loadData()` upon dismissal after an OCC error, allowing immediate re-editing without closing the parent gallery.
  - **Delete Confirm Modal Auto-Close on Error (Item 29)**: Moved `setDeleteTarget(null)` into `finally` block in `handleConfirmDelete`, ensuring the delete confirmation modal dismisses on failure to reveal the red error banner in the parent gallery.
  - **Media Reorder Controls Filter Scoping (Scenario 4.7, Item 30)**: Restricted `Move Left` and `Move Right` buttons strictly to the `All` tab (`isAllTab = activeFilter === 'all'`), omitting reorder controls when viewing filtered subsets (`General` / `Variant-Specific`) to prevent out-of-order partial swaps with invisible items and preserving a single authoritative gallery sequence.
  - **Make Cover Button Tag Scoping (Scenario 4.7, Item 31)**: Restricted the "Make Cover" button to untagged assets (`asset.tags.length === 0 && !isCover`), adhering strictly to `plan/26 §5` where variant-tagged assets serve as Variant Leads and cannot serve as the product cover.
  - **In-Place Media Save State Update (Item 32)**: Implemented `handleMediaSaved(savedAsset)` in `ProductMediaDialog` updating `mediaAssets` locally in-place on add and edit, eliminating redundant `loadData()` invocations, skeleton flashing, and 4 parallel network refetches. Added `{ background: true }` support for silent OCC conflict resyncs.

- 2026-10-28 — Remediated Catalog Options & Variants UI findings (Group 2 & Group 3 punch-list items 16–20):
  - **Archived Products Row Actions (Scenario 2.9, 3.11, Item 16)**: Added missing 'Configure Options' and 'Manage Variants' row menu items for archived products in `ProductList`, providing access to their read-only dialogs.
  - **Actions Column Header Suppression in Read-Only Mode (Scenario 2.9, Item 17)**: Hidden the 'Actions' `<th>` and `<td>` in `ProductOptionsDialog` when in view-only / read-only mode, eliminating the orphaned empty column header.
  - **Option Delete Confirm Dialog Auto-Close on Rejection (Scenario 2.7, Item 18)**: Auto-closed `OptionDeleteConfirmModal` upon in-use conflict rejection (`409 CONFLICT`), allowing immediate visibility of the localized error banner on the parent dialog.
  - **Toast Interaction Guard for Modals & Drawers (Scenario 3.6, Item 19)**: Implemented `isToastInteraction` in `@shopnetic/ui` so `ModalContent` and `DrawerContent` ignore outside interactions inside `[data-sonner-toaster]` or `[data-sonner-toast]`, preventing soft-delete 'Undo' toast clicks from closing open dialogs.
  - **Variant Dimensions Positive Number Hardening (Scenario 3.10, Item 20)**: Replaced untyped `dims` in `@shopnetic/contracts` with `variantDimsSchema` enforcing positive integers (`> 0`) for `length`, `width`, and `height`, tightened `variantFormSchema` validation in `ProductVariantsDialog` to reject `0mm`, and updated `catalog.json` error copy.

- 2026-11-02 — Hardened & Remediated Product Forms, Options, Variants & Matrix Generation (Scenarios 1.19–1.21, 2.3, 3.2–3.4, 3.10, 3.12–3.13):
  - **Category Combobox Hierarchy (Scenario 1.19)**: Replaced flat, unsearchable category select in `ProductFormModal` with searchable `CategoryCombobox` displaying hierarchical breadcrumb paths (`c.path`) with optical slash styling and keyboard navigation.
  - **Brand Combobox & 100-Item Truncation Fix (Scenario 1.20)**: Replaced flat 100-item truncated brand select with server-side debounced `BrandCombobox` querying `listBrandsPage({ q, limit: 30 })` with localized names (`displayName.en`) and empty-state guidance.
  - **Slug Auto-Regeneration on Edit Clear (Scenario 1.21)**: Hardened slug handling in `ProductFormModal` to auto-regenerate a valid URL slug from the product title on edit submission if cleared, eliminating validation failures caused by empty strings.
  - **Base Price Ceiling (Scenario 1.21)**: Added $999,999.00 (`PRODUCT_BASE_PRICE_MAX_MINOR = 99_999_900`) business sanity ceiling across `@shopnetic/contracts`, backend `priceMinorSchema`, and frontend `product-form-modal.tsx`.
  - **Staff Rejection Note Bounds & Live Gauge (Scenario 1.21)**: Enforced 2,000 character ceiling (`PRODUCT_REJECTION_NOTE_MAX = 2_000`) on staff rejection notes across `@shopnetic/contracts` and backend `productSpecSchema`, with live character gauge (`X / 2,000`) and max-length blocking in `ProductFormModal`.
  - **Offered Values Search & Localization (Scenario 2.3)**: Added search input to filter available option values by code or label in `ValueSelectModal` (`ProductOptionsDialog`), and localized "Select all", "Deselect all", and empty state copy in `catalog.json`.
  - **Variant Form Boundary Hardening & OCC 409 (Scenario 3.10)**: Enforced SKU length max 64 (`VARIANT_SKU_MAX = 64`), weight ceiling 10,000,000 g (`VARIANT_WEIGHT_MAX_G = 10_000_000`), and dimension ceiling 100,000 mm (`VARIANT_DIM_MAX_MM = 100_000`) across contracts, backend schemas, and frontend inputs; applied integer keystroke/paste restrictions (`inputMode="numeric"`, `integerKeyDownHandler`, `integerPasteHandler`) with `noValidate` on forms; wired 409 CONFLICT detection with `products.variants.form.err.conflict` and `onConflict()` resync callback in `VariantFormModal`.
  - **Matrix Generator Combinations Cap & SKU Pre-Flight (Scenarios 3.2, 3.12)**: Implemented 600 combinations hard ceiling (`VARIANT_BULK_GENERATE_MAX = 600`) in `GeneratorModal` hard-blocking generation above 600; added pre-flight SKU prefix validation (`prefix.length + maxSuffixLen <= 64`) with inline error; added search filter over combinations checklist with open-transition reset isolation; added partial generation error recovery (deselecting succeeded variants on midway error so user can inspect and retry remaining failed combos); localized status badges and selection count labels.
  - **Variant List Pagination & Responsive Breakpoint (Scenarios 3.4, 3.13)**: Upgraded backend `VariantService` and controller with offset pagination (`limit: 30`, `rankedNextCursor`) and multi-token debounced search `q` across SKU, GTIN, and option value codes/labels; preserved unbounded full list fallback when no query params are provided for existing callers (e.g. `ProductOffersDialog` variant tabs); wired frontend `listVariantsPage` with 250ms debounced search, "Showing X of Y variants", "Load more variants" button, and `<768px` (`md:hidden`) responsive card view with right-aligned metrics and compact mobile action buttons.
  - **Shared Constants Direct Import (Rule V2)**: Directly imported `PRODUCT_BASE_PRICE_MAX_MINOR` and `PRODUCT_REJECTION_NOTE_MAX` in `product-form-modal.tsx` from `@shopnetic/contracts` rather than duplicating literals.

- 2026-10-28 — Remediated & Hardened Products UI Sweep Punch-List (Scenarios 1.1–1.18):
  - **3P Moderation Payload (Scenario 1.8)**: Updated `ProductFormModal` (`submitWithStatus`) in review mode to dispatch minimal status-only payloads (`{ status, expectedUpdatedAt, ...(spec ? { spec } : {}) }`), omitting immutable product attributes (`title`, `slug`, `brandId`, `basePriceMinor`, `currency`, `description`) to satisfy backend `PRODUCT_IN_REVIEW` (422) guard on approval and rejection.
  - **Select Typeahead in Modals (Scenario 1.5, Monorepo-Wide)**: Resolved Radix UI focus-trap conflict where `Dialog` focus scope prevented in-modal `Select` typeahead and keyboard navigation by overriding `@radix-ui/react-focus-scope` to `1.3.1` across the monorepo workspace.
  - **Restore Dialog Copy (Scenario 1.10)**: Added dedicated `restoreTitle` ("Restore product?") and `restoreMessage` ("“{name}” will be moved back to the live list.") i18n keys in `catalog.json` and updated `ProductList`, replacing premature past-tense toast reuse.
  - **Create Modal Autofocus & Draft Indicator (Scenario 1.4)**: Added `initialFocusRef` prop to `FormModal` and bound to the Title input in create mode; rendered clear `StatusBadge` ("Draft") and explanatory hint (`defaultDraftHint`) in create mode.
  - **Base Price Leading-Zero Normalization (Scenario 1.5)**: Added `normalizeDecimalString` on blur in `numeric-input.ts` to strip non-numeric characters and trim leading zeros (e.g. `0000000` -> `0`, `0019.99` -> `19.99`).
  - **Design-System Disabled Field Contrast & Editor Non-Editable Ring (Scenarios 1.7, 1.17)**: Upgraded disabled form controls across `packages/ui` (`Input`, `Select`, `PasswordInput`, `Checkbox`, `Switch`, `OtpInput`) from `disabled:opacity-50` to `disabled:opacity-75 disabled:bg-muted/40` for WCAG AA readability; suppressed focus rings and pointer events on the non-editable description editor when disabled.
  - **Products List Default Status Filter (Scenario 1.1)**: Defaulted Products list status filter to `"all"` on initial load when no URL parameter is provided.
  - **TipTap Description Editor Enhancements (Scenario 1.17)**: Added symmetrical table commands (Add row before/after, Add column before/after, Delete row/column/table); updated Table popover with `hideClose` to eliminate "3×3" badge crowding; replaced apparel-specific templates with category-neutral localized templates in `next-intl` (Features & Specifications, Care & Maintenance, Why You'll Love It); distinguished Link popover title ("Edit link").
  - **BFF Dev-Debug Header Forwarding (Infrastructure)**: Whitelist-forwarded incoming `x-debug-*` headers (`x-debug-fault`, `x-debug-delay`) and `x-correlation-id` through Next.js BFF proxy route handlers to the upstream NestJS API.

- 2026-11-04 — Remediated Stale Undo Toast Dismissal, Search Filter Matrix Preservation & Live Form Suggested SKU (Batch 3, Scenarios 3.24, 3.25, 3.26):
  - **Stale Undo Toast Scoped Dismissal & Calm Fallback (Scenario 3.24)**: Extended `useSoftDeleteWithUndo` with `dismissUndoIf(predicate)`, `getPendingDeletedItem()`, `alreadyGoneOnUndo` message, and graceful `NOT_FOUND` error handling, returning calm informational toast ("This combination now has a new variant — nothing to undo.") when an undo attempt targets a soft-deleted tombstone physically destroyed on backend re-creation; scoped proactive dismissals strictly to collisions where newly created or generated variants match the soft-deleted variant's `comboSignature` or `skuCode` (preserving active undo toasts on unrelated creations), and scoped `ProductOptionsDialog` cascade undo dismissals strictly to removals of the matching option type.
  - **Search Filter Preservation of All Combinations Generated State (Scenario 3.25)**: Decoupled matrix completion check (`allCombosGenerated`) from query-filtered counts to use `unfilteredTotalVariants`, preventing search queries from falsely re-enabling "+ Add Variant" and "Generate Variants" buttons or hiding the completion banner.
  - **Manual Variant Form Live Suggested SKU & User Override Preservation (Scenario 3.26)**: Added live uppercase SKU code suggestion (e.g. `BLK-M`) in `VariantFormModal` pre-filling the SKU input when pristine while strictly preserving user manual edits or explicit clear across subsequent axis selections, displaying a `Suggested: {sku}` hint only when custom input differs from suggestion.
  - **Quality Gates & Test Coverage**: Added comprehensive unit tests in `use-soft-delete-with-undo.test.ts` (17/17 green), `product-options-dialog.test.tsx` (13/13 green), and `product-variants-dialog.test.tsx` (40/40 green; 716/716 admin tests passing across 60 files); verified clean `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, 41/41 API unit tests, and 233/233 API integration tests.

- 2026-11-04 — Generate Variant Matrix SKU Prefix Dynamic Limit & Stacked Layout (Scenarios 3.22, 3.23):
  - **Dynamic SKU Prefix Limit & Proactive Length Clamping (Scenario 3.23)**: Derived `maxAllowedPrefixLength` dynamically as `VARIANT_SKU_MAX (64) - longest suggestedSku suffix among checked combinations`; applied dynamic `maxLength` and live keystroke clamping; added live `{length}/{maxAllowedPrefixLength}` counter with alert coloring; wired reactive `useEffect` to immediately re-validate the already-typed prefix whenever checked combinations change, proactively flagging `errPrefixTooLong` if a newly checked combination causes combined SKU to exceed 64 chars without requiring new keystrokes; disabled Generate button while prefix exceeds dynamic limit.
  - **Stacked Combination Row Layout (Scenario 3.22)**: Replaced two-column side-by-side row layout with stacked layout placing combination badges on the top line and suggested SKU preview on its own dedicated full-width line beneath badges, preventing premature text clipping while preserving `min-w-0 block truncate` and full `title` tooltip fallback.
  - **Selection Resolution Deduplication (D2 Reuse)**: Consolidated 4 duplicate blocks of variant selection resolution in `product-variants-dialog.tsx` into shared `resolveVariantSelections` and `formatVariantSelectionsLabel` helpers.
  - **Quality Gates & Test Coverage**: Added dedicated unit tests in `product-variants-dialog.test.tsx` (raising admin unit test suite to 707 passed across 60 test files); verified clean `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, 41/41 API unit tests, and 233/233 API integration tests.

- 2026-11-04 — Resolved Variant Delete Toast Labels, 1-Char Size Search Filtering, SKU Prefix Truncation & Unconditional Offers Search (Scenarios 3.21, 3.22, 5.31):
  - **Human-Readable Variant Delete Toast Labels (Scenario 3.21)**: Rewrote `labelOfVariant` in `ProductVariantsDialog` to build readable option-type and option-value labels from `v.selections` (e.g. `"Variant “Color: Navy” deleted."`) or fall back to `"Single / Base Variant"`, eliminating internal UUID `comboSignature` leakage to the user interface.
  - **Single-Character Token Search & Relevance Scoring in Comboboxes (Scenario 3.21)**: Added configurable `minLength` option to `tokenize(query, { minLength })` (defaulting to 2 to maintain noise suppression elsewhere, with `minLength: 1` enabled in `OptionValueCombobox` and `ValueSelectModal`); implemented exact code match (+100), exact label match (+80), code prefix (+50), and label prefix (+30) scoring bonuses so single-character apparel size searches (`"s"`, `"m"`, `"l"`) immediately filter and rank the intended values.
  - **SKU Prefix Truncation in Cartesian Generator Checklist (Scenario 3.22)**: Added `gap-3` and `min-w-0` to the combination checkbox container and wrapped the SKU preview span in `min-w-0 shrink truncate` with a full-string `title` tooltip in `GeneratorModal`, preventing long prefixes from blowing out the modal's horizontal bounds.
  - **Unconditional Offers Search Input Rendering (Scenario 5.31)**: Removed the `totalForSelected > 30` conditional check in `ProductOffersDialog`, rendering the search input unconditionally whenever viewing offers for a variant to match the search experience across the rest of the catalog.
  - **Quality Gates & Test Coverage**: Added dedicated unit tests in `search.test.ts`, `product-offers-dialog.test.tsx`, and `product-variants-dialog.test.tsx` (raising admin unit test count from 690 to 700 passed across 60 test files); verified clean `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, 41/41 API unit tests, and 233/233 API integration tests.

- 2026-11-04 — Resolved Product Options, Variants & Offers Word-Break Search, Infinite Scroll, Cascade Variant Deletion & Comboboxes (Scenarios 2.11, 2.12, 3.16, 3.17, 3.18, 3.19, 5.31):
  - **Offered Values Picker Word-Break Search & Scroll-Down Pagination (Scenario 2.11)**: Updated `ValueSelectModal` in `ProductOptionsDialog` with multi-word token search (`tokenize`/`matchScore`), progressive scroll-down pagination (batches of 25 items via `IntersectionObserver` sentinel), and `<SearchInput>` with trailing clear button (click and `Esc`).
  - **Cascade Variant Delete Confirmation on Option Value Removal (Scenario 2.12)**: Implemented `CascadeVariantDeleteConfirmModal` in `ProductOptionsDialog` prompting before removing offered values that active variants use ("Removing {value} will delete {count} existing variants using it"); on confirmation, soft-deletes referencing variants with a 5s countdown undo toast; added defense-in-depth in backend `ProductOptionService.setValues` to automatically mark referencing variants deleted and emit `catalog.variant_deleted` outbox records, preventing ghost active variants and re-enabling "Generate Variants" and "+ Add Variant" buttons.
  - **Continuous Infinite Scroll for Product Variants List (Scenario 3.16)**: Replaced manual button-based "Load more variants" with scroll-triggered `IntersectionObserver` sentinel and loading spinner in `ProductVariantsDialog`, seamlessly appending next pages on scroll down.
  - **Multi-Word Token Search for Product Variants (Scenario 3.17)**: Upgraded backend `VariantService.list` to match variants containing any token (`where.OR = tokens.flatMap(...)`) with candidate retrieval bounded at `take: 1000` (`orderBy: [{ position: 'asc' }, { id: 'asc' }]`) significantly reducing truncation risk for products up to 1,000 variants without dropping early-ordered variants, ranked in-memory by match score so variants matching multiple tokens bubble to top; upgraded variants search bar to `<SearchInput>` with clear button.
  - **SKU Prefix Inline Validation Error & Combination Word-Break Search (Scenario 3.18)**: Repositioned SKU prefix validation error directly beneath the SKU prefix input field using a `Field` component in `GeneratorModal`; upgraded combination search to multi-word token matching with `<SearchInput>`.
  - **Variant Axis Combobox with Swatches & Keyboard Navigation (Scenario 3.19)**: In `VariantFormModal`, replaced plain `<select>` inputs with searchable `OptionValueCombobox` featuring live filtering, keyboard navigation (`useComboboxKeyboardNav`), hex swatch indicator dots, and `<SearchInput>`.
  - **SQL-Native Blended Ranked Search in Offers (Scenario 5.31)**: Upgraded `OfferService.list` to execute native SQL-level blended ranked search using the canonical `buildTokenSearch` joining `inventory.offer` with `seller.seller` and `seller.shop`, ordering by `${scoreSql} DESC, o.price_minor ASC, o.id ASC` directly in PostgreSQL before pagination, eliminating arbitrary candidate truncation; awards score bonuses for exact phrase/token matches ("Beta Store") to the top while preserving partial cross-seller matches ("alpha gamma", "nordic har") without dropping either; upgraded offers search input to `<SearchInput>` with clear button.
  - **Standard Search Clear Button (`SearchInput`) Across Modals**: Added `isLoading` spinner support and forwarded `onKeyDown` to `<SearchInput>` in `@shopnetic/ui`; replaced inputs in `BrandCombobox`, `CategoryCombobox`, `SellerCombobox`, and `WarehouseFormModal` with `<SearchInput>` ensuring trailing clear buttons across all catalog popovers and dialogs.
  - **Verification Quality Gates**: Confirmed clean `pnpm typecheck` across all 16 workspaces, clean `pnpm lint`, clean `pnpm format:check`, 689/689 admin unit tests passing, 41/41 API unit tests passing, and 231/231 API integration tests passing.

- 2026-11-05 — Upgraded Option Tag Selector to Searchable Combobox Pattern (Scenario 4.12, Commit 4):
  - **Shared `OptionValueCombobox` (`option-value-combobox.tsx`)**: Extracted and unified variant axis selector and media card tag selector into a reusable combobox primitive supporting live filtering via `tokenize` and `matchScore`, keyboard navigation via `useComboboxKeyboardNav`, hex swatch rendering, compact mode (`compact: true`) with `min-w-0 flex-1` for cell containment, and popover alignment (`align: 'start' | 'end'`).
  - **Product Media Gallery Tagging**: Upgraded media card option tag dropdowns from plain `<Select>` to searchable `<OptionValueCombobox>` with instant search filtering, swatch colors, untagged option, and clean cell containment.
  - **Unit Tests**: Added 7 unit tests in `option-value-combobox.test.tsx` (all passing) and verified all 36 tests in `product-media-dialog.test.tsx` and 40 tests in `product-variants-dialog.test.tsx`.

- 2026-11-06 — Hardened Product Media Gallery Architecture, Lifecycle & UX:
  - **Image Upload Performance Optimization**: Removed synchronous Sharp 18-variant generation on the API server's main thread during media creation and updates, delegating 100% of variant processing to `ImageVariantQueue` and background worker; eliminated the 20-30s request hang, making image uploads fast and non-blocking.
  - **Kind Switcher Lock & Extension Guard**: Disabled Image/Video switcher when a file is staged or uploaded in the dropzone to prevent cross-kind mismatched saves (e.g. image saved as video); switching kinds while manually typing automatically clears incompatible file extensions; added backend 415 `MEDIA_TYPE_INVALID` verification on internal `fileKey` extension mismatch.
  - **Internal Storage Key Immutability & Copy Action**: Rendered internally-generated storage keys (`product/{ownerId}/*`) as read-only with a 1-click "Copy Key" clipboard button and "Replace File" dropzone; external URLs remain editable; added backend 404 existence validation via `StorageService.fileExists` to reject nonexistent keys.
  - **Lazy Loading & Dummy Broken-Media Fallback**: Standardized `<ResponsiveImage>` and all admin media cards/modals with `loading="lazy"`, `decoding="async"`, and automatic fallback to `DUMMY_MEDIA_PLACEHOLDER` on image load error or missing assets.
  - **OCC Conflict Auto-Recovery**: Handled HTTP 409 optimistic concurrency control conflicts caused by background workers bumping `updated_at` (when writing image variants or probing video duration) by auto-fetching fresh media assets, updating `expectedUpdatedAt`, and notifying the user to re-save with the synchronized state, eliminating false OCC lockouts without disruptive data loss.
  - **Upload Error Submit Shielding**: Disabled form submit button and discarded staged file references whenever an oversized file (>50MB) or invalid magic bytes error occurs, preventing accidental invalid submissions.
  - **Unsaved Orphan Cleanup Lifecycle & Scheduler**: Activated hourly BullMQ background sweep via `scheduleRecurringSweep(3_600_000)` on application bootstrap to purge orphaned staging blobs; wired immediate best-effort abort via `abortUpload` and `deleteTempFile` on modal Cancel/Discard.

- 2026-11-05 — Implemented Amazon-Style Hover Magnifier & Upload Key Locking (Scenarios 4.19, 4.20):
  - **Dropzone FileKey Read-Only Lock (Scenario 4.19)**: In `MediaFormModal`, locked `fileKey` input to `readOnly` after successful dropzone file upload, accompanied by confirmation hint (`fileKeyLockedHint`) and visual styling (`cursor-not-allowed select-all`), preventing manual path tampering that leaves uploaded storage blobs orphaned; clicking the dropzone remove ("X" / "Change file") button clears `fileKey` and unlocks manual typing.
  - **Amazon-Style Hover Magnifier (`image-magnifier.tsx`) & Image Inspection Modal (Scenario 4.20)**: Built `ImageMagnifier` component with cursor-following lens, side flyout zoom panel (`backgroundSize: ${zoom * 100}%`), keyboard navigation (arrow keys to pan, escape to dismiss), touch support, and `prefers-reduced-motion` compliance; built `ImageInspectionModal` featuring previous/next image navigation, zoom scale selector (`1.5x`, `2.5x`, `4x`), mode switcher (`Side preview` vs `Loupe`), fullscreen toggle, and error fallback; added 1-click inspection from image thumbnail cards and hover overlay actions.
  - **Magnifier Resiliency, Overflow & Boundary Placement Fix**: Expanded modal width to `max-w-5xl xl:max-w-6xl w-[96vw]` with `overflow-y-auto overflow-x-hidden` on `ModalBody` to completely eliminate modal horizontal scrollbars while preserving vertical scrolling fallback on short/compact viewports; added dedicated desktop preview guide placeholder (`w-80 h-80 xl:w-96 xl:h-96`) reserving layout space so side flyout aligns 100% inside modal boundaries without clipping; implemented boundary-aware auto-placement (`flyoutPlacement: 'auto' | 'right' | 'left' | 'inside'`) flipping or docking Picture-in-Picture opposite the cursor when viewport space is constrained; decoupled flyout panel with absolute positioning and 80ms mouseleave / 100ms touchend hysteresis debouncing to prevent boundary flicker; auto-focuses container on hover/click for instant arrow-key panning; stops event propagation on Escape key when zoomed.
  - **Media Card Hover Action Refinements**: Refactored "Make Cover" button to icon-only (`Star` icon, `size-7 p-0 rounded-full shrink-0`) and added accessible `title` attributes to all action buttons across media cards (`playPreview`, `moveLeft`, `setAsCover`, `inspectImage`, `edit`, `delete`, `moveRight`).
  - **Unit Tests**: Added 7 unit tests for `ImageMagnifier` in `image-magnifier.test.tsx` and 36 tests in `product-media-dialog.test.tsx` (all passing).

- 2026-11-09 — Implemented Video Adaptive-Bitrate Transcoding (HLS + DASH) (Phase 6, Scenario 4.43):
  - **Database & Contracts**: Added `streaming_manifests Json?` to `catalog.media_asset` via migration `20261109150000_media_asset_streaming_manifests`; defined `streamingManifestsSchema`, `VIDEO_STREAMING_RENDITIONS` (4-rendition ladder: 240p, 480p, 720p, 1080p), and `resolveStreamingManifestsUrls` helper in `@shopnetic/contracts`; added `QueueName.VIDEO_TRANSCODE` and `VideoTranscodeJob` interface in `@shopnetic/events`.
  - **Modular Monolith API (`apps/api`)**: Added `VideoTranscodeQueueService` registered in `QueueModule`; updated `MediaService.create()`, `toView()`, and `remove()` to enqueue transcoding on active internal videos, resolve public URLs for streaming manifests, and clean up stream artifacts.
  - **Background Worker (`apps/workers`)**: Implemented `video-transcode-generator.ts` using native `ffmpeg` with source resolution capping to output HLS playlists (`master.m3u8`, variant playlists, `.ts` segments) and DASH manifest (`manifest.mpd`); implemented `video-transcode-processor.ts` supporting both local uploads and S3 with concurrency 2; wired `enqueueTranscode` callback into `video-moderation-processor.ts` to trigger transcoding immediately when moderation approves a video; updated `media-cleanup-processor.ts` to recognize `product/{ownerId}/stream/{assetId}/` prefixes and preserve stream segments while purging abandoned transcode artifacts.
  - **Admin UI (`apps/admin`)**: Updated `ProductMediaDialog` video cards to render a green `HLS` badge when `streamingManifests` is populated; extended `startVariantPolling` to continue polling until `streamingManifests` is ready; updated `VideoPreviewModal` to render `HLS/DASH •` in header description and load the adaptive HLS stream with progressive MP4 fallback.
  - **Unit & Integration Tests**: Added test coverage in `@shopnetic/contracts`, `video-transcode-queue.service.test.ts`, `video-transcode-generator.test.ts`, `video-transcode-processor.test.ts`, and `product-media-dialog.test.tsx` (all passing).

- 2026-11-11 — Review Queue Toolbar Redesign & Consolidated Filters Popover (Scenarios 6.1, 6.2, 6.21):
  - **Toolbar Consolidation**: Replaced the separate tab row and type filter with a unified toolbar mirroring the Audit Log pattern (`audit-log.tsx`): `SearchInput` on the left and a "Filters" button with `SlidersHorizontal` icon on the right opening a non-blocking `Popover` panel with stacked Draft status and Owner type Select dropdowns.
  - **Pending Count Badge on Filters Button**: Added a reactive counter badge on the main "Filters" trigger button displaying `totalPending` whenever $> 0$, keeping pending volume visible at a glance without opening the panel.
  - **Clear Filters & URL Deep-Link Resilience**: Added a single "Clear filters" button outside on the toolbar (mirroring `audit-log.tsx` 1:1, omitting redundant inner clear) triggered when search, status, or type are non-default; lazily initialized filter state on mount from URL search parameters (`searchParams.get(...)`) via `parseStatus` and `parseOwnerType`, and synchronized filter state client-side via `useUrlParamsSync`, enabling filter state to survive page loads, refreshes, and deep links.
  - **All-Reject Partial Review Handling**: Relaxed `reviewShadowDraftRequestSchema` in `@shopnetic/contracts` so `action: 'partial'` permits empty `approvedFields` when `rejectedFields` is non-empty; enforced rejection reason or note when rejected fields are present.
  - **Backend Rejection Persistence & Proposer Notification**: Updated `ShadowDraftService.reviewDraft` to persist `rejectionReason` whenever any fields are rejected in a partial batch (not gated on `nextStatus === 'rejected'`), emit outbox event (`catalog.draft_rejected` or `catalog.draft_partially_approved` with `reason`), and trigger notification emails delivering contextual subjects (full approval, partial approval, complete decline, and a dedicated `"Some proposed changes for {title} require revision"` subject and lead when rejected fields coexist with still-pending fields) along with pending field summaries to draft proposers.
  - **Admin Diff Modal Self-Correction & Feedback**: In `ShadowDraftDiffModal`, auto-promotes `effectiveAction` to `'reject'` when all proposed fields are rejected, sends `action: 'partial'` with `rejectedFields` when some fields are rejected while others stay pending, displays `"Rejected fields removed from draft."` success toast, and provides specific localized error messaging (`errors.partialApprovalRequiresDecision`) when API validation constraints are unmet.
  - **Quality Gates**: Added 7 unit tests across `catalog.test.ts`, `shadow-draft.service.test.ts`, `review-queue-list.test.tsx`, and `shadow-draft-diff-modal.test.tsx`; full test suites clean (72 contracts, 157 API, 822 admin); typecheck, lint, and prettier format verified.

- 2026-11-10 — Implemented Catalog Review Queue, Shadow Versioning & 3-Tier Sensitivity Governance (Scenarios 6.1–6.15, 7.14–7.15):
  - **Database Schema & Migration Hygiene**: Created `catalog.product_shadow_draft` table with polymorphic owner support (`product`, `offer`, `stock`), JSONB snapshots, changed fields tracking, and a partial unique index guaranteeing at most 1 `pending_review` draft per owner entity at any time; preserved baseline migration checksum while introducing subsequent migration `20261110173000_product_shadow_draft_fk_restrict` to enforce `ON DELETE RESTRICT` foreign key integrity on `product_id`.
  - **3-Tier Sensitivity Classification Engine**: Built `SensitivityClassificationService` categorizing field changes into Tier 1 (auto-approved / live update), Tier 2 (apply + audit log), and Tier 3 (diverted to shadow draft, gating live row); calculated relative price spikes ($\ge 30\%$) against live base and offer prices; mapped Products, Offers, and Stock.
  - **Operational Invariant for Stock**: Documented that `StockService` is wired to `SensitivityClassificationService` and `ShadowDraftService` as structural scaffolding, while all Stock attributes (`onHand`, `safetyStock`, `backorder`, `restockEta`) are Tier 1 auto-apply by design (zero friction per Amazon operational model), rendering stock review diversion an intentional no-op ready for future governance needs.
  - **Shadow Versioning Lifecycle & Concurrency (Decision 1 & OCC)**: Built `ShadowDraftService` with optimistic concurrency control (`expectedUpdatedAt`), concurrent edit batching (latest edit wins), and reopened draft snapshot isolation (pruning previously-rejected fields from draft snapshots on new resubmissions, preventing accidental resurrection); wired product soft-delete / archive cascade auto-cancelling pending shadow drafts (`cancelPendingDraftsForProduct`).
  - **Offer Price Spike Review Diversion**: Wired `OfferService.update()` to divert price spikes $\ge 30\%$ and Tier 3 modifications (`currency`, `condition`) to `catalog.product_shadow_draft` with `ownerType: 'offer'`, while allowing routine updates (< 30%) and Tier 1/2 operational fields to apply immediately to the live offer.
  - **Review Notification Mailer**: Injected `MailQueueService` into `ShadowDraftService` to enqueue transactional review notification emails to draft proposers on `approve`, `reject`, and `partial` review actions.
  - **Back Office Admin UI & Diff Inspection**: Built `/catalog/review-queue` with tabs (`pending`, `approved`, `rejected`, `all`), debounced token search, owner type filtering, and deep-link spotlight highlighting (`useHighlightTarget`); built `ShadowDraftDiffModal` with side-by-side comparison, flattened dotted paths for nested attributes, 3-tier sensitivity badges, mandatory rejection reason validation, and 3-state per-field partial approval (`approve` | `undecided` / pending | `reject`) with header quick-action toggles; fully localized all copy and controls via `next-intl` (CODING-RULES L1).
  - **Quality Gates & Specifications**: Added Section 10 Group 6 UI Tests Specification (Scenarios 6.1–6.15) and Group 7 Resiliency tests (Scenarios 7.14–7.15); passed full automated test suites (151 API tests / 818 Admin tests clean).

- 2026-11-09 — Implemented Blurhash Placeholder Generation & Rendering (Scenario 4.42):
  - **Worker Pipeline Blurhash Generation**: Integrated `generateBlurhash` using Sharp (downsample to 32px preserving aspect ratio, ensure RGBA) and `blurhash.encode(data, width, height, 4, 3)` into `image-variant-processor.ts` for both image assets and video poster frames (`isPoster: true`), persisting the computed string to `media_asset.blurhash` in the same processing pass.
  - **Client-Side Placeholder Rendering**: Updated `ResponsiveImage` in `@shopnetic/ui` with `decodeBlurhashToDataUrl` (decodes blurhash into 32x32 RGBA pixels and renders via offscreen canvas data-URL) and applied as background preview style with `data-blurhash-active="true"` until `onLoad` fires.
  - **UI Integration**: Forwarded `blurhash={asset.blurhash}` across `ProductMediaDialog` (image cards & video poster thumbnails), `ImageMagnifier`, `ProductMedia` (Storefront), and `SellerProductMedia` (Seller portal).
  - **Backfill Script**: Created `apps/workers/scripts/backfill-media-blurhash.ts` (`pnpm --filter @shopnetic/workers media:backfill-blurhash`) with multi-storage support (S3 & local uploads directory resolution) to backfill blurhash placeholders for all pre-existing media assets.
  - **Unit Tests**: Added blurhash generation assertions in `image-variant-processor.test.ts` and placeholder rendering lifecycle assertions in `image-magnifier.test.tsx`.

- 2026-11-04 — Hardened Product Forms, Options, Variants UX & Unmapped Category Fallback Integration Tests (Scenarios 1.22, 1.23, 2.10, 3.12, 3.14, 3.15):
  - **Brand Combobox Infinite Scroll (Scenario 1.22)**: Replaced manual pagination cap with shared `useScrollLoad` and `useDebouncedSearch` in `BrandCombobox`; auto-detects `max-h-56` listbox container as scroll root; fetches initial page with `limit=30` and appends subsequent pages via sentinel intersection observer without row duplication; merges known/selected brands for off-page label retention; clamps ArrowDown navigation at boundary of currently loaded items.
  - **Product Description 10,000-Character Ceiling & Dynamic Gauge (Scenario 1.23)**: Introduced `PRODUCT_DESCRIPTION_MAX_CHARS = 10_000` ceiling in `@shopnetic/contracts`, backend `productDescriptionDocSchema`, and frontend `RichTextEditor`; wired dynamic character gauge (`{chars} / 10,000`) turning amber at 90% (9,000 chars) and red at >10,000 with inline validation error and backend HTTP 422 rejection.
  - **Title & Slug Character Gauges & Validation Error Display (Scenario 1.23)**: Removed restrictive `maxLength={200}` from Title input to allow natural typing with live `{chars} / 200` badge; added live `{chars} / 200` badge to Slug input; wired clear inline field validation error (`"Keep title to 200 characters or fewer."`) blocking form submission; verified backend parity with `PRODUCT_TITLE_MAX = 200` and `PRODUCT_SLUG_MAX = 200`.
  - **Base Price Bounds & Minor Units (Scenario 1.23)**: Enforced base price ceiling (`PRODUCT_BASE_PRICE_MAX_MINOR = 99_999_900n`), minimum (`0`), and currency minor unit constraints in frontend `product-form-modal.tsx` and backend `priceMinorSchema`.
  - **Product Options Responsive Card View (Scenario 2.10)**: Added responsive `< lg` (`< 992px`) card layout to `ProductOptionsDialog` displaying option name, variant axis badge, applicability badge, offered value pills, and action buttons cleanly without horizontal clipping.
  - **Variants Search Focus Retention (Scenario 3.12)**: Hardened `ProductVariantsDialog` search input to retain cursor focus and active typing state across 250ms debounced server fetches without modal re-rendering or unmounting.
  - **Mobile Full-Width Configure Options Button (Scenario 3.15)**: Set "← Configure Options" back-navigation button to full width (`w-full sm:w-auto`) on small screens (`< sm`) where footer action buttons wrap into a row view.
  - **Variant Combination Bidirectional Re-Creation & All-Generated State (Scenario 3.14)**: Synchronized variant deletion with `totalVariants` state and generator checklist, immediately clearing "All possible variant combinations have already been generated." and re-enabling "Generate Variants" and "+ Add Variant" buttons; verified symmetric bidirectional restoration on Undo toast action; added fallback across frontend and backend for categories with zero `CategoryOption` mappings.
  - **Backend Integration Test & Review Environment Verification**: Added integration test in `apps/api/src/catalog/variant.service.integration.test.ts` asserting `VariantService.validateSelections` falls back to assigned product options as axes when `categoryOptionCount === 0` (raising API integration tests to 231/231 passing); verified review database (:5434) and main dev database (:5433) parity.

- 2026-11-02 — Hardened Variant Card Metrics Layout & Re-Creation on Combination Deletion (Scenarios 3.13, 3.14): updated `ProductVariantsDialog` responsive card view layout to shift GTIN/barcode, weight, and dimensions to the full right with `text-right` directly underneath the active status badge while maintaining SKU code left-aligned with `min-w-0`; resolved combination deletion bug where products in categories lacking explicit `CategoryOption` records defaulted `variantAxes` to empty (`maxCombos: 1`), permanently locking `allCombosGenerated` to true; added fallback across `ProductVariantsDialog`, `GeneratorModal`, and `VariantFormModal` to treat assigned product options as variant axes when `categoryOptions.length === 0`; added corresponding fallback in backend `VariantService.validateSelections` (`categoryOptionCount === 0`); seeded category options for `color` and `size` on `fx-rtx-series` fixtures; added 3 unit tests in `product-variants-dialog.test.tsx` (all 24 passing, 689/689 admin unit tests clean); and verified typecheck, lint, and formatting.

- 2026-11-02 — Wired Cursor-Based Infinite Scroll Pagination to SellerCombobox (Scenario 5.22): integrated shared `useScrollLoad` and `useDebouncedSearch` into `SellerCombobox` for Create Offer and New Warehouse modals; auto-detects `max-h-56` listbox container as scroll root; fetches initial page with limit=50 and appends subsequent pages via sentinel intersection observer without row duplication; merges known/selected sellers for off-page label resolution; clamped ArrowDown keyboard navigation at the boundary of currently loaded items; added 3 unit tests in `seller-combobox.test.tsx` (26/26 passed; 686/686 admin unit tests clean); updated Section 10 UI Tests Specification (Scenario 5.22).

- 2026-11-18 — Storefront Phase 9: In Section 9.1 Item 14, documented deferral of HLS/DASH video playback and seller offer-owned media (blocked on transcoding pipeline output and seller offer-media upload pipeline, with 0 active rows having manifests or offer owners).

- 2026-11-02 — Enhanced Offers, Stock & Combobox Navigation Resilience (Scenarios 5.28, 5.29, 5.30): raised `ProductOffersDialog` responsive card breakpoint to `<1024px` (`lg:hidden`), ensuring the 680px table never clips horizontally on viewports under 1024px; replaced manual "Load more offers" button with real scroll sentinel (`IntersectionObserver` with rootMargin) for continuous infinite scroll down; fixed search input icon collision typo (`pl-8.5` -> `pl-9`); implemented comprehensive keyboard navigation (ArrowDown, ArrowUp, Enter to select, Escape to close, mouse hover sync) and active option scroll-into-view (`scrollIntoView({ block: 'nearest' })`) across all 4 catalog comboboxes (`SellerCombobox`, `CountryCombobox`, `CategoryCombobox`, `BrandCombobox`, including None/Unbranded option); added `isoDateTimeSchema` (1970–2100) and `restockEtaSchema` (1970–2100 + `target >= today` past-date floor) with backend `RESTOCK_ETA_PAST` (422) in `ErrorCode` and localized inline error feedback across `OfferFormModal` and `StockAdjustModal`; defaulted `sellerId` to empty ("Select seller…") on modal open in create mode; tightened `VariantService.list` slice logic and regression tests; updated Section 10 UI Tests Specification (Scenarios 5.28, 5.29, 5.30); and verified all 673 admin unit tests, 41 API unit tests, and 230 API integration tests pass clean.

- 2026-10-26 — Hardened & Remediated TipTap Description Editor & Video Playback (Scenarios 1.17, 4.13): resolved create-mode draft recovery collision by automatically clearing `shopnetic:draft:product-desc:create` from `sessionStorage` upon modal cancel/close, component unmount (in-app route navigation with React StrictMode-resilient delayed cleanup), and creation in `ProductFormModal`; isolated `EditorToolbar` into a memoized subcomponent with referentially stable `onToggleFullscreen` (`useCallback`) subscribing to TipTap `selectionUpdate` and `transaction` events, preventing unnecessary parent editor re-renders on cursor movements while maintaining immediate active highlight responsiveness; hardened fullscreen Escape handling in `RichTextEditor` to close open toolbar popovers (table, emoji, link, templates) before exiting the fullscreen overlay with `stopImmediatePropagation()`, preventing premature parent modal dismissal; constrained `productDescriptionTableCellAttrsSchema` align attribute to `z.enum(['left', 'center', 'right'])` matching TipTap table cell capabilities while allowing justify on paragraphs and headings; synchronized DOM `<video>.playbackRate = 1` on asset switch in `VideoPreviewModal`; purged orphaned i18n keys (`capturePoster`/`frameCaptured`); added poster image `onError` fallback in gallery cards; expanded unit tests (`rich-text-editor.test.tsx` 25/25 green, `product-form-modal.test.tsx` 25/25 green, `product-media-dialog.test.tsx` 21/21 green; 553/553 admin unit tests, 41/41 API unit tests, 218/218 API integration tests, 23/23 monorepo tasks clean).

- 2026-10-23 — Implemented Tables, Text Alignment, Sub/Superscript, Emoji Picker, Draft Recovery & Video Controls (Scenarios 1.17, 4.13): extended TipTap ProseMirror schema in `@shopnetic/contracts` with `table`, `tableRow`, `tableHeader`, `tableCell`, `textAlign` (left/center/right/justify), `superscript`, and `subscript`; updated `docToPlainText` to format tables with tab/newline delimiters and updated `isDocEmpty` to treat table elements as non-empty; added toolbar controls for Superscript, Subscript, Align Left, Align Center, Align Right, Align Justify, Table Popover (Insert 3×3, Add/Delete Row, Add/Delete Column, Delete Table), Curated Emoji Popover, and `sessionStorage` draft recovery banner with one-click Restore and Discard; hardened `RichTextEditor` with semantic document comparison (`areDocsEqual`) and `{ emitUpdate: false }` prop sync preventing false form dirtiness and unneeded edit mutations; enhanced `VideoPreviewModal` with Fullscreen toggle (`requestFullscreen`), "Edit details" modal transition to `MediaFormModal`, and "Capture poster frame" timestamp badge; added unit tests in `rich-text-editor.test.tsx` (18/18 green) and `product-media-dialog.test.tsx` (20/20 green); and confirmed full green quality gates across all workspaces (541/541 admin unit tests, 41/41 api unit tests, 218/218 api integration tests, 23/23 turborepo tasks).

- 2026-10-24 — Remediated & Hardened Video Preview Playback & TipTap Description Editor (Scenarios 1.17, 4.13): resolved 5 draft recovery bugs in `RichTextEditor` by scoping `sessionStorage` draft keys per product (`shopnetic:draft:product-desc:${id ?? 'create'}`) to eliminate cross-product collisions, re-validating drafts against `productDescriptionDocSchema.safeParse` prior to restoration, auto-clearing drafts on successful save in `ProductFormModal`, sorting document keys recursively in `cleanDoc` to prevent Postgres JSONB key-reordering false positives/negatives, and completely suppressing draft banner/persistence in read-only/review mode (`disabled=true`); prevented Escape key from dismissing parent form modal when exiting fullscreen editor mode via capture-phase listener with `stopImmediatePropagation`; added `align` cell attribute to `productDescriptionTableCellAttrsSchema` and rewrote `isDocEmpty` with recursive tree walker detecting nested tables; wired reactive toolbar active state updates on pure cursor movements via `onSelectionUpdate`/`onTransaction`; synchronized video playback speed selector with native controls via `onRateChange` and reset to 1x on video change; connected "Capture poster frame" to pre-fill `posterKey` (`${fileKey}#t=${time}`) in `MediaFormModal`; updated unit test suites (`rich-text-editor.test.tsx` 22/22 green, `product-media-dialog.test.tsx` 21/21 green, `product-description.test.ts` 9/9 green; 546/546 admin tests, 41/41 API unit tests, 218/218 API integration tests, 23/23 monorepo tasks clean).
- 2026-10-23 — Implemented E-Commerce Enhancements for Video Preview & TipTap Description Editor (Scenarios 1.17, 4.13): upgraded `VideoPreviewModal` with `muted` attribute (resolving browser autoplay-with-sound blocking policy), interactive playback speed switcher (`0.5x`, `1x`, `1.25x`, `1.5x`, `2x`), 'Open original' external file link, and previous/next gallery video navigation with asset counter badge and keyboard arrow navigation; enhanced `RichTextEditor` with continuous live word and character counters in the footer bar alongside the 50KB JSON byte gauge (`X words • Y characters | Z KB / 50 KB`), full-screen distraction-free overlay mode with Escape keyboard shortcut exit, and reusable content templates dropdown inserting valid AST blocks (Features & Specifications, Materials & Care, Highlights & Story); polyfilled standard `Range.prototype.getClientRects` and `Range.prototype.getBoundingClientRect` in `vitest.setup.ts` preventing JSDOM ProseMirror coordinate calculation errors on selection focus; added 1 unit test in `product-media-dialog.test.tsx` (17/17 green) and 3 unit tests in `rich-text-editor.test.tsx` (13/13 green); and updated Section 10 UI Tests Specification.
- 2026-10-23 — Executed Comprehensive Architecture & Codebase Sweep (Catalog Products & Inventory): compiled Master Validation & Resilience Matrix across all 10 forms and modals; verified PostgreSQL and NestJS modular monolith as Single Source of Truth (SSoT) with closed Zod pipes and defensive read transformations (`toDescriptionView`); audited plain-text sanitization in `ProductService.toAuditSnapshot` and `diff.ts`; documented multi-token search scoring haystack scope (Title and Slug) isolating ProseMirror AST JSON; added 7 client-side field validation and server error mapping tests in `product-form-modal.test.tsx` (empty title, invalid/reserved slug, decimal price rules, `PRODUCT_SLUG_TAKEN`, `PRODUCT_BRAND_REQUIRED`, `PRODUCT_BRAND_NOT_ALLOWED`, `VALIDATION_ERROR`); added Scenario 1.18 to Section 10 UI Tests Specification; persisted architecture sweep report in `plan/26-architecture-sweep-report.md`; and verified all unit/integration test suites (529/529 admin unit tests, 39/39 api unit tests, 218/218 api integration tests, 23/23 monorepo tasks).
- 2026-10-23 — Hardened Rich Description Security, Accessibility & Link Insertion (B3 Polish): patched WHATWG URL standard tab/newline stripping bypass (`[\t\n\r\0]` rejection in `isValidDescriptionLinkHref` and `PRODUCT_DESCRIPTION_LINK_HREF_REGEX`) preventing open-redirect host escapes like `/\t/evil.com`; aligned accessibility by binding `id` directly to TipTap's `contenteditable` container (`editorProps.attributes`) and implementing dedicated `label[for]` click-to-focus delegation without redundant hidden inputs or Chrome `aria-hidden="true"` console interventions; enforced bounded height (`min-h-[140px] max-h-[260px] overflow-y-auto`) with a pinned formatting toolbar; enhanced link popover to require display text when cursor selection is empty while skipping text input when editing highlighted text; asserted explicit `VALIDATION_ERROR` (422) on HTTP boundary ZodBodyPipe rejections; and verified all 10 unit tests in `rich-text-editor.test.tsx`, 14 in `product-form-modal.test.tsx`, and 15 integration tests in `product.service.integration.test.ts` (522/522 admin tests, 39/39 api unit tests, 218/218 api integration tests, 23/23 monorepo tasks).
- 2026-10-22 — Implemented TipTap ProseMirror Rich Product Description Editor (B3 Phase A, Scenario 1.17): introduced structured ProseMirror/TipTap JSON AST schema (`@shopnetic/contracts/src/catalog-description.ts`) with strict node/mark allowlist (`doc`, `paragraph`, `heading` [levels 2, 3], `bulletList`, `orderedList`, `listItem`, `blockquote`, `horizontalRule`, `hardBreak`, `text`, `bold`, `italic`, `strike`, `link`), protocol validation for links (`http(s)://`, `mailto:`, `tel:`, `/` with protocol-relative escape rejection), 50,000-byte true UTF-8 JSON size cap, and backward-compatible string-to-doc wrapping; updated `productSchema`, `createProductRequestSchema`, `updateProductRequestSchema`, and `ProductService.toView()` in backend modular monolith; hardened TipTap StarterKit with `underline: false` to prevent unallowed marks via Ctrl+U; converted audit log descriptions to human-readable plain text via `docToPlainText` in `ProductService` and `diff.ts`; built accessible `RichTextEditor` (`apps/admin/src/features/catalog/products/rich-text-editor.tsx`) featuring 13-action formatting toolbar, anchored Link Popover dialog, byte size indicator near limits, accessible screen-reader textarea synchronization with focus forwarding, and container click-to-focus; wired into `ProductFormModal` via `Controller`; verified full unit and integration test suites (522/522 admin tests, 39/39 api unit tests, 218/218 api integration tests, 23/23 monorepo tasks); and documented Scenario 1.17 in Section 10 UI Tests Specification.
- 2026-10-22 — Implemented Video Preview Playback Modal (B10, Scenario 4.13): made video media card play badges interactive (`aria-label={t('products.media.playPreview')}`) in `ProductMediaDialog` (`apps/admin/src/features/catalog/products/product-media-dialog.tsx`); introduced `VideoPreviewModal` displaying `<video src={asset.fileKey} poster={asset.posterKey} controls autoPlay />` with title, duration metadata, and fallback error handling for broken or unreachable media keys; verified video unmounts cleanly on close/escape to halt playback; added 2 unit tests in `product-media-dialog.test.tsx` (16/16 green); and documented Scenario 4.13 in Section 10 UI Tests Specification.
- 2026-10-22 — Enforced Defense-in-Depth Required Options Guard on Product Creation: hardened `ProductService.create()` (`apps/api/src/catalog/product.service.ts`) to verify `categoryOption` for required axes when `input.status === 'active'`, throwing `PRODUCT_OPTION_NOT_CONFIGURED` (422) if required category options exist, ensuring direct API calls cannot bypass activation invariants; added integration test coverage; and aligned test description in `product-media-dialog.test.tsx`.
- 2026-10-22 — Implemented Search Relevance Ranking, Seller Disambiguation & Integration Test Teardown: enhanced shared `buildTokenSearch` (`apps/api/src/common/text-search.ts`) with multi-tier weighted relevance scoring (exact phrase matches +10, all-tokens match +5, primary-field matches +2 per token, primary full phrase +10, prefix +10, exact title +20) and integrated `primarySql` across Product, Category, Brand, OptionType, and ValueSet services; disambiguated seller picker entries in `WarehouseFormModal` and `OfferFormModal` with unique shop slug / ID handles (`${name} (${typeTag}) • @${slug}`); added teardown in `afterAll` across `inventory.service.integration.test.ts`, `variant.service.integration.test.ts`, and `seller.service.integration.test.ts` preventing test fixture accumulation; purged 209 orphan products and 97 duplicate sellers from local development database; and added dedicated search-ranking unit and integration test assertions.
- 2026-10-22 — Implemented Catalog & Admin UX & Resilience Polish (Scenarios 1.13, 6.13, 1.6, 6.5): resolved offline navigation crash by switching `useUrlParamsSync` to direct `window.history.replaceState` (avoiding background RSC fetch on query param updates); resolved status filter carry-over bug in `BrandList` by resetting `statusFilter` to `'all'` when switching to or mounting on the `Archived` tab (via manual click or deep-link target); unified category tree-view error copy with shared `{tCommon('list.loadError')}`; and updated `ProductList` desktop table row and mobile card to a flexible 2-line title layout with `line-clamp-2`, `break-words`, and an optically aligned top-right origin badge (`1P`/`3P`).
- 2026-10-21 — Hardened Multi-Warehouse, 3P Seller Scoping & Offers/Stock UI Sync (Batch 6): updated `WarehouseService.list(sellerId?: string)` to accept optional `sellerId` and return all active warehouses across sellers when omitted; updated `AdminWarehouseController.list` to forward query param without hardcoded `shopnetic-retail` fallback; added seller picker dropdown to `WarehouseFormModal` with UUID validation (`err.sellerRequired`), generic subtitle, and responsive address grid (`grid-cols-1 sm:grid-cols-2`); fixed `StockAdjustModal` input vertical misalignment by switching grid from `items-end` to `items-start`, and guarded row state initialization to preserve user edits across array churn; defaulted offer form price to empty string when creating new offers; hardened `ProductOffersDialog` with `selectedVariantIdRef` and `lastSyncedInitialVariantIdRef` preventing active tab snap-back on delete resync, retry, or delayed undo callbacks; memoized `sellerWarehouses` for `StockAdjustModal` and updated `handleStockUpdated` to keep `stockAdjustState.offer` in sync; rendered neutral "Backorder Available" badge in offers table stock cell; and added `{variants.length}` count badge in `ProductVariantsDialog` header.
- 2026-10-21 — Implemented systemic reactive modal boundary containment for floating select dropdowns (Batch 5, B11 hardening): introduced `ModalBoundaryContext` and `useModalBoundary` in `@shopnetic/ui` so `ModalContent` reactively captures and provides its mounted DOM element to all descendant components; enhanced `SelectContent` in `@shopnetic/ui` to automatically bind `collisionBoundary` to the enclosing modal (with fallback to caller override) and `collisionPadding={8}`, resolving overflow risk across all modal+Select combinations in the monorepo; applied `min-w-0 flex-1` cell-width flexbox hardening and `align="end"` to compact right-aligned selects in `ProductMediaDialog` (media option tagging) and `ProductOptionsDialog` (Single Value Skip picker); added dedicated integration test in `media.service.integration.test.ts` asserting `media.listForOwner` succeeds on pending products while mutations reject with `PRODUCT_IN_REVIEW` (409); added unit test suite in `select-boundary.test.tsx` verifying reactive boundary propagation, deferred async mounting, sibling modal transitions without leakage, and nested modal scoping; updated Section 10 UI Tests Specification (Scenarios 4.12, 6.9, 6.10, 6.11, 6.12) and `plan/22-risks-and-open-questions.md` (Q35, R21).
- 2026-10-21 — Remediated Catalog Options, Variants & Moderation hardening (Batch 4): gated `PRODUCT_IN_REVIEW` (409) behind `!allowArchived` in `ProductOptionService`, `VariantService`, and `MediaService` so that read operations (`list()`) on pending products cleanly return data while mutations remain locked; removed ungated Delete action from pending product row menu in `ProductList` and guarded backend `ProductService.remove` with `PRODUCT_IN_REVIEW` (422) to enforce that pending proposals must be processed via review; localized "Pending Review" and "Archived" badge labels via `t('products.status.*')` and unified `isArchived` detection across all 4 product sub-dialogs (`ProductOptionsDialog`, `ProductVariantsDialog`, `ProductMediaDialog`, `ProductOffersDialog`); wired `productSpecSchema` as the single source of truth for `product.spec` across `productSchema`, `createProductRequestSchema`, and `updateProductRequestSchema` in `@shopnetic/contracts`; added tests for pending list reads, delete rejection, reject without note, stock adjustment on pending products, and vendor proposal banner fallback when seller lookup fails; updated Section 10 UI Tests Specification (Scenarios 1.7, 2.1, 2.9, 3.2, 3.11, 4.11, 5.6).
- 2026-10-20 — Implemented Catalog Options, Variants & Moderation hardening (Batch 4): locked product fields in review mode (`ProductFormModal`) and enforced backend validation rejecting field edits on pending products with `PRODUCT_IN_REVIEW` (422); guarded `pending -> active` transitions with `Permission.PRODUCT_APPROVE` and audit log `catalog.product_approved`; implemented rejection feedback modal saving `spec.rejectionNote` / `spec.rejectedAt` with audit log `catalog.product_rejected`; closed side-doors across all sub-services (`ProductOptionService`, `VariantService`, `MediaService`, `OfferService`, `StockService`) rejecting mutations on pending products (`PRODUCT_IN_REVIEW` 409) and archived parents (`PRODUCT_PARENT_ARCHIVED` 409); established view-only gating across all 4 product sub-dialogs (`ProductOptionsDialog`, `ProductVariantsDialog`, `ProductMediaDialog`, `ProductOffersDialog`) for both archived and pending products with "Pending Review" and "Archived" status badges and descriptive subtitles; resolved vendor proposal attribution banner directly via `getSeller(sellerId)` endpoint; added backend activation guard requiring category options to be configured (`PRODUCT_OPTION_NOT_CONFIGURED` 422); enhanced `ProductOptionsDialog` with empty required axis detection banners, swatch hex indicators on offered value pills, and localized Single Value Skip dropdown; hardened `GeneratorModal` with explanatory warning banner identifying empty axes when combos = 0; updated Section 10 UI Tests Specification (Scenarios 1.7, 2.1, 2.9, 3.2, 3.11, 4.11, 5.6).
- 2026-10-20 — Migrated Catalog instance modals (`VariantFormModal`, `MediaFormModal`, `OfferFormModal`, `WarehouseFormModal`) to `react-hook-form` + `@hookform/resolvers/zod` + Zod schemas with localized inline field errors, and hardened `StockAdjustModal` with numeric keystroke/paste restrictions and row-level inline error states; implemented numeric keystroke prevention and paste sanitation utilities (`apps/admin/src/lib/numeric-input.ts`) for integer dimensions, weights, quantities, and decimal prices; established single-source-of-truth currency module in `@shopnetic/contracts` with ISO allowlist validation, zero-decimal currency (JPY) minor unit support, and server-side cross-field validation rules for offers; updated Section 10 UI Tests Specification (Scenarios 3.10, 4.10, 5.17, 5.18, 5.19).
- 2026-10-20 — Extended Optimistic Concurrency Control (OCC) across Variant, MediaAsset, ProductOption, Warehouse, and Seller via `expectedUpdatedAt` contract schemas and 409 CONFLICT checks; added `POST /admin/v1/products/:productId/variants/:id/restore` endpoint with active-state (`VARIANT_ALREADY_ACTIVE`), combo-collision (`VARIANT_COMBO_EXISTS`), and archived-parent (`PRODUCT_PARENT_ARCHIVED`) guards; wired Variant soft-delete to `useSoftDeleteWithUndo` with 5s countdown timer toast; added destructive `OptionDeleteConfirmModal` for ProductOption delete; preserved hand-managed `category_path_gist_idx` index in migration; ensured ProductList create tab-switching resets secondary filters; added Seller OCC and variant restore integration/unit test suites; and implemented pin-to-top spotlight highlighting on create across Product, Brand, OptionType, and ValueSet lists.
- 2026-10-15 — Updated UI Tests Specifications (Sections 10, 11, 12, 13, 14) for unified Radix Select architecture across Catalog domain: elevated SelectContent (z-[60]), solid base background with white text on selected item, lighter tint on hover without ticks, removal of synthetic `__none__` dummy items, automatic single-warehouse selection with empty state fallbacks in offer creation, and complete test verification sweep across Brands, Option Types, Value Sets, Categories, and Products.
- 2026-10-15 — Updated Section 10 UI Tests Specification with backend-denormalized variant combination option names and labels (eliminating raw UUID fallbacks), row-wise mobile footer button wrapping in ProductVariantsDialog, responsive StockAdjustModal header layout, concise 1P/3P origin badges, labeled mobile card rows (eliminating ambiguous bullet chains), and capForMessage string truncation across dynamic select dropdowns.
- 2026-10-15 — Updated Section 10 UI Tests Specification with Grouped Popover Filters, Clear filters action, reactive pending review list removal, clean no-op edit save bypass, pre-archive status restoration, text truncation tooltips, single-line tabular prices, small viewport (<1200px) responsive card views, and refreshed dedicated verification screenshots (12-products-filters-popover-open, 13-products-status-filter-reset, 14-products-cell-truncation-and-price, 15-products-archived-reference-names).
- 2026-10-09 — Added Section 15 (Category Hierarchy & Tree Management) UI Tests Specification relocated from plan/11; synchronized Section 10 Buy-Box and variant delimiter invariants; updated Sections 11 (Brands), 12 (Option Types), 13 (Value Sets), and 14 (Category Options) UI Tests Specifications; updated build progress for Inventory & Buy-Box features.
- 2026-08-31 — Initial draft.
